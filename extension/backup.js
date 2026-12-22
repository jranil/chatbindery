(() => {
  'use strict';
  const A = Archive;
  const choice = (t) => JSON.stringify([t.area, t.name, t.duplicate ? t.index : null]);
  async function connectTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.startsWith('https://web.whatsapp.com/'))
      throw Error('Open WhatsApp Web in the active tab, then use the side panel.');
    const target = { tabId: tab.id };
    const [injection] = await chrome.scripting.executeScript({ target, files: ['reader.js'] });
    // Some Chromium builds don't return the last expression of an injected file.
    const session =
      injection?.result ||
      (
        await chrome.scripting.executeScript({
          target,
          func: () => globalThis.DayfileReader?.session,
        })
      )[0]?.result;
    if (!session) throw Error('Could not connect to WhatsApp Web. Reload the tab and try again.');
    const call = async (op, data = null) => {
      // Send Stop independently of a pending script or attachment read.
      if (op === 'stop' && session)
        chrome.tabs.sendMessage(tab.id, { type: 'dayfile-stop', session }).catch(() => {});
      const [response] = await chrome.scripting.executeScript({
        target,
        func: async (op, arg, session) => {
          if (location.origin !== 'https://web.whatsapp.com') return { error: 'WhatsApp Web closed.' };
          try {
            return { value: await globalThis.DayfileReader(op, arg, session) };
          } catch (e) {
            return { error: e.message };
          }
        },
        args: [op, data, session],
      });
      if (!response?.result || response.result.error)
        throw Error(response?.result?.error || 'WhatsApp stopped responding.');
      return response.result.value;
    };
    call.onVisibility = (callback) => {
      const listen = (message, sender) => {
        if (
          sender.tab?.id === tab.id &&
          message?.type === 'dayfile-visibility' &&
          message.session === session
        )
          callback(message.hidden);
      };
      chrome.runtime.onMessage.addListener(listen);
      return () => chrome.runtime.onMessage.removeListener(listen);
    };
    return call;
  }
  // WhatsApp may serve a binary with no type or file extension.
  function fileType(data, kind) {
    const header = String.fromCharCode(...data.subarray(0, 12));
    if (header.startsWith('%PDF-')) return 'application/pdf';
    if (header.startsWith('\xff\xd8\xff')) return 'image/jpeg';
    if (header.startsWith('OggS')) return 'audio/ogg';
    if (header.startsWith('RIFF') && header.endsWith('WAVE')) return 'audio/wav';
    if (header.startsWith('ID3')) return 'audio/mpeg';
    const audio = kind === 'voice' || kind === 'audio';
    if (header.slice(4, 8) === 'ftyp') {
      const brand = header.slice(8, 12);
      if (/^(heic|heix|hevc|hevx)$/.test(brand)) return 'image/heic';
      if (/^(mif1|msf1)$/.test(brand)) return 'image/heif';
      if (/^(avif|avis)$/.test(brand)) return 'image/avif';
      return audio ? 'audio/mp4' : 'video/mp4';
    }
    if (header.startsWith('\x1a\x45\xdf\xa3')) return audio ? 'audio/webm' : 'video/webm';
    return '';
  }
  async function collect(call, id, stop, kind) {
    const chunks = [];
    let offset = 0,
      size,
      mime,
      detected;
    do {
      if (stop()) throw Error('Stopped');
      const part = await call('chunk', { id, offset });
      if (!part?.encoded || !Number.isSafeInteger(part.size) || part.size < 1) return null;
      if (!offset) {
        size = part.size;
        mime = part.mime;
      }
      if (size !== part.size || mime !== part.mime) return null;
      const data = Uint8Array.fromBase64
        ? Uint8Array.fromBase64(part.encoded)
        : Uint8Array.from(atob(part.encoded), (c) => c.charCodeAt(0));
      if (!data.length || offset + data.length > size) return null;
      if (!offset && (!mime || mime === 'application/octet-stream')) detected = fileType(data, kind);
      chunks.push(new Blob([data]));
      offset += data.length;
    } while (offset < size);
    return new Blob(chunks, { type: detected || mime });
  }
  const needsFile = (m) =>
    m.kind && m.kind !== 'view once' && !m.files?.some((f) => !f.missing && !f.preview);
  // Give older menu and two-stage document failures one more pass beyond
  // the incremental checkpoint. Further retries are explicit.
  const missedMedia = (m) =>
    ((!m.fileIssue || m.fileIssue === 'control') && ['voice', 'audio', 'video'].includes(m.kind)) ||
    (m.kind === 'document' && m.fileIssue === 'timeout');
  function alreadySaved(chats, item, options) {
    if (!item.previewKey || item.unread || item.duplicate) return false;
    const matches = chats.filter((c) => c.source === 'web' && c.name === item.name);
    if (matches.length !== 1) return false;
    const c = matches[0];
    if (
      !c.renderedRows ||
      !c.lastWeb ||
      c.previewKey !== item.previewKey ||
      !!c.archived !== (item.area === 'archived') ||
      (item.group && !c.group)
    )
      return false;
    if (options.profilePhones && !c.group && !c.phone && !c.profileChecked && !A.phoneNumber(c.name))
      return false;
    return !c.messages.some(
      (m) =>
        m.cut ||
        m.unknown ||
        m.files?.some((f) => f.missing) ||
        (options.files && needsFile(m) && !m.files?.some((f) => f.preview)),
    );
  }
  class Backup {
    constructor(store, call, update, canSkip = () => {}) {
      this.store = store;
      this.call = call;
      this.hidden = false;
      this.update = (label) => {
        this.label = label;
        if (!this.hidden && !this.stopped) update(label);
      };
      this.unsubscribe = call.onVisibility?.((hidden) => {
        if (this.stopped || this.hidden === hidden) return;
        this.hidden = hidden;
        this.watchRead?.();
        update(hidden ? 'Paused · Return to WhatsApp Web to resume.' : this.label);
      });
      this.canSkip = canSkip;
      this.readTimeout = 15000;
      this.session = new AbortController();
      this.stopped = false;
      this.report = {
        started: new Date().toISOString(),
        listed: 0,
        expected: 0,
        skipped: 0,
        unchanged: 0,
        announcements: [],
        manual: [],
        failed: 0,
        saved: 0,
        added: 0,
        downloaded: 0,
        results: [],
        errors: [],
      };
    }
    stop() {
      if (this.stopped) return;
      this.stopped = true;
      this.session.abort();
      this.active?.abort();
      this.canSkip(false);
      this.call('stop').catch(() => {});
    }
    async close() {
      this.unsubscribe?.();
      const done = this.call('end').catch(() => {});
      // Cleanup is scoped to this reader. A hung tab must never hold the folder lock.
      if (!this.stopped) {
        let timer;
        await Promise.race([
          done,
          new Promise((resolve) => {
            timer = setTimeout(resolve, 500);
          }),
        ]);
        clearTimeout(timer);
      }
      this.hidden = false;
    }
    skip() {
      this.active?.abort();
    }
    async read(op, data) {
      const signal = (this.active || this.session).signal;
      signal.throwIfAborted();
      let timer, abort;
      const interrupt = new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        this.watchRead = () => {
          clearTimeout(timer);
          // Listing scrolls the entire sidebar and can take minutes.
          if (!this.hidden && op !== 'list')
            timer = setTimeout(
              () => reject(Error('Timed out reading ' + op + '.')),
              op === 'download' ? this.readTimeout * 4 : this.readTimeout,
            );
        };
        this.watchRead();
      });
      try {
        const value = await Promise.race([this.call(op, data), interrupt]);
        signal.throwIfAborted();
        return value;
      } finally {
        clearTimeout(timer);
        this.watchRead = null;
        signal.removeEventListener('abort', abort);
      }
    }
    async listing(which) {
      this.update(which === 'all' ? 'Reading chats and groups…' : 'Reading archived chats…');
      const list = await this.read('list', which);
      if (!list.items.length) throw Error('No chats found. Widen WhatsApp Web and select All.');
      this.report.listed += list.items.length;
      this.report.expected += list.count;
      if (list.count > list.items.length)
        this.report.errors.push(
          which + ' · Found ' + list.items.length + ' of ' + list.count + ' rows. Check the list.',
        );
      return list;
    }
    async choices() {
      try {
        const first = await this.listing('all');
        if (!first.archived) return first.items;
        try {
          return first.items.concat((await this.listing('archived')).items);
        } finally {
          if (!this.stopped) await this.read('back');
        }
      } finally {
        await this.close();
      }
    }
    async attachment(c, row, progress) {
      const signal = this.active.signal;
      const label = row.name || row.kind;
      this.update(progress + ' · ' + (row.downloadable ? 'Downloading ' : 'Saving ') + label);
      let blob;
      try {
        const readFile = () => collect(this.read.bind(this), row.id, () => signal.aborted, row.kind);
        if (row.available && !row.downloadable) blob = await readFile();
        // A video player can expose a streaming URL that isn't a readable file.
        const retry =
          !blob &&
          row.available &&
          !row.downloadable &&
          ['video', 'voice', 'audio', 'document'].includes(row.kind);
        if (row.downloadable || retry) {
          let ready = await this.read('download', { id: row.id, retry: !!retry });
          if (ready?.available) {
            blob = await readFile();
            // A direct download can reveal a streaming player instead of a file.
            // Ask for the message menu once, without playing the stream.
            if (!blob && ready.fromPlayer) {
              ready = await this.read('download', { id: row.id, retry: true, menuOnly: true });
              if (ready?.available) blob = await readFile();
            }
          }
          if (blob) {
            row.name = ready.name || row.name;
            if (row.kind === 'file' || row.kind === 'photo') row.kind = ready.kind || row.kind;
            row.preview = !!ready.preview;
          } else if (row.available && row.preview) blob = await readFile();
          else row.fileIssue = ready?.issue || 'read';
        }
      } catch (err) {
        signal.throwIfAborted();
        if (
          /WhatsApp Web closed|no tab with id|cannot access contents|stopped responding|session changed|Chat changed|selection changed/i.test(
            err.message,
          )
        )
          throw err;
        row.fileIssue = 'read';
        return;
      }
      signal.throwIfAborted();
      if (!blob?.size) {
        row.fileIssue ||= 'read';
        return;
      }
      delete row.fileIssue;
      if (row.kind === 'file') row.kind = A.kind(row.name || '', blob.type);
      row.files = [await this.store.put(c, blob, row)];
      row.name ||= row.files[0].name;
    }
    async capture(t, rescan, progress) {
      const open = (item) =>
        this.read('open', {
          ...item,
          skipAnnouncements: this.store.options.skipAnnouncements !== false,
        });
      let opened;
      try {
        opened = await open(t);
      } catch (e) {
        // Incoming messages reorder the virtual list while other chats are open.
        // Never guess a new index for names that aren't unique.
        if (e.message !== 'Chat moved or disappeared.' || t.duplicate) throw e;
        this.update(progress + ' · Finding chat…');
        const list = await this.read('list', t.area);
        const match = list.items.filter((item) => item.name === t.name);
        if (match.length !== 1 || match[0].duplicate) throw e;
        if (match[0].announcement && this.store.options.skipAnnouncements !== false) return null;
        opened = await open(match[0]);
      }
      const { group, announcement } = opened;
      if (announcement) return null;
      let c,
        downloaded = 0,
        existing,
        previous,
        coverage = '',
        phone = false,
        stalled = 0,
        boundary,
        reachedBoundary = false,
        previousGap = false,
        retryFiles,
        disjoint = false;
      const seen = new Map(),
        pending = new Set(),
        positioned = new Set(),
        windows = [],
        attempted = new Set();
      const freshRows = (batch = []) => {
        const rows = batch.length ? new Map([...batch.map((m) => [m.id, m]), ...seen]) : seen;
        return A.normalize(
          windows
            .slice()
            .reverse()
            .flat()
            .map((id) => rows.get(id))
            .filter(Boolean),
          this.store.options.order,
        );
      };
      const checkpoint = async (rows) => {
        const draft = await this.store.commit({
          ...c,
          messages: A.merge(c.messages, rows),
          renderedRows: false,
          coverage: 'Interrupted · retry',
          lastWeb: '',
        });
        // Keep the original baseline for counts and incremental stop conditions.
        c.dir = draft.dir;
        c.updated = draft.updated;
      };
      for (let page = 0; page < 5000; page++) {
        if (this.stopped) throw Error('Stopped');
        let snap = await this.read('page', page > 0);
        if (!snap.data.length) snap = await this.read('page', 'retry');
        const batch = snap.data;
        if (!batch.length) {
          if (seen.size) break;
          if (snap.phone) throw Error('Older history on phone, no messages loaded');
          if (snap.pending?.length) throw Error('Message rows did not load');
          throw Error('No readable messages on the web');
        }
        if (!c) {
          const old = A.findChat(this.store.chats, t, batch);
          c = old ? { ...old } : this.store.startChat(t, group || batch.some((m) => m.group));
          if (!t.openChat) c.archived = t.area === 'archived';
          existing = new Map(c.messages.map((m) => [m.id, m]));
          if (this.store.options.files)
            retryFiles = new Set(
              c.messages
                .filter(
                  (m) =>
                    needsFile(m) && !m.files?.some((f) => f.preview) && (t.openChat || missedMedia(m)),
                )
                .map((m) => m.id),
            );
          // A deleted last message must not force a full scan. Use real, recent
          // web IDs, never timestamps, pending rows or manually attached files.
          const draft = c.coverage === 'Interrupted · retry';
          const legacy = c.renderedRows == null && c.messages.some((m) => m.unknown);
          if (!rescan && !draft && !legacy && old) {
            const tail = c.recentWeb || c.messages.slice(-32).map((m) => m.id);
            boundary = new Set(
              tail.filter(
                (id) => existing.has(id) && !existing.get(id).unknown && !id.startsWith('file:'),
              ),
            );
            if (c.lastWeb && existing.has(c.lastWeb) && !c.lastWeb.startsWith('file:'))
              boundary.add(c.lastWeb);
          }
        }
        const order = snap.order || batch.map((m) => m.id);
        if (previous && !order.some((id) => previous.ids.has(id))) disjoint = true;
        const earlier = order.filter((id) => !positioned.has(id));
        if (earlier.length) {
          windows.push(earlier);
          for (const id of earlier) positioned.add(id);
        }
        for (const id of snap.pending || []) {
          if (!seen.has(id) && (!existing.has(id) || existing.get(id).unknown)) pending.add(id);
        }
        // Persist the transcript before the first attachment can create a files-only folder.
        if (!c.updated && this.store.options.files && batch.some((m) => m.available || m.downloadable))
          await checkpoint(freshRows(batch));
        for (const m of batch) {
          this.active.signal.throwIfAborted();
          pending.delete(m.id);
          retryFiles?.delete(m.id);
          const saved = existing.get(m.id);
          const prior = seen.get(m.id);
          if (prior && m.unknown && (prior.body || prior.kind || prior.files?.length)) continue;
          const row = { ...prior, ...m };
          if (prior?.body && (!m.body || (m.cut && !prior.cut))) {
            row.body = prior.body;
            row.cut = prior.cut;
          }
          if (!m.sender && prior?.sender) row.sender = prior.sender;
          if (
            this.store.options.files &&
            (m.available || m.downloadable) &&
            m.kind !== 'view once' &&
            !attempted.has(m.id) &&
            !saved?.files?.some((f) => !f.missing && (!f.preview || (m.preview && !m.downloadable)))
          ) {
            attempted.add(m.id);
            await this.attachment(c, row, progress);
            this.active.signal.throwIfAborted();
            if (
              row.kind === 'document' &&
              row.fileIssue === 'timeout' &&
              (saved?.fileIssue === 'timeout' || saved?.fileIssue === 'retry-timeout')
            )
              row.fileIssue = 'retry-timeout';
            if (row.files) downloaded++;
          }
          if (prior?.files && !m.name) row.name = prior.name;
          if (!m.stamp && prior?.stamp) row.stamp = prior.stamp;
          if (!row.day && prior?.day) row.day = prior.day;
          seen.set(m.id, row);
        }
        this.update(progress + ' · ' + seen.size.toLocaleString() + ' messages · page ' + (page + 1));
        phone ||= snap.phone;
        reachedBoundary ||=
          boundary && batch.some((m) => boundary.has(m.id) && (!m.unknown || m.id === c.lastWeb));
        if (!retryFiles?.size && reachedBoundary) {
          previousGap = c.renderedRows === false;
          coverage = c.coverage || 'Reached previous backup';
          break;
        }
        if (snap.atEnd) {
          coverage = phone ? 'Older history on phone' : 'Reached top of web chat';
          break;
        }
        if (previous && snap.pos >= previous.pos && !earlier.length) stalled++;
        else stalled = 0;
        if (stalled >= 3) break;
        if ((page + 1) % 20 === 0) await checkpoint(freshRows());
        previous = { ids: new Set(order), pos: snap.pos };
      }
      this.active.signal.throwIfAborted();
      if (
        this.store.options.profilePhones &&
        !c.group &&
        !group &&
        !A.phoneNumber(c.name) &&
        ((!c.phone && !c.profileChecked) || rescan) &&
        ![...seen.values()].some((m) => m.group)
      ) {
        this.update(progress + ' · Contact info');
        try {
          const number = A.phoneNumber(await this.read('profile'));
          if (number) c.phone = number;
          c.profileChecked = true;
        } catch (e) {
          // A failed optional lookup should not discard a completed transcript.
          this.active.signal.throwIfAborted();
          if (e.message === 'Timed out reading profile.') this.call('cancel').catch(() => {});
          this.report.errors.push(t.name + ' · Contact info unavailable.');
        }
      }
      this.active.signal.throwIfAborted();
      this.canSkip(false);
      this.active = null;
      const issue = disjoint
        ? 'Pages did not overlap'
        : pending.size
          ? pending.size + (pending.size === 1 ? ' message' : ' messages') + ' did not load'
          : !coverage
            ? 'Scroll stopped before the top'
            : previousGap
              ? 'Older gap · rescan to retry'
              : '';
      const partial = !!issue;
      const fresh = freshRows();
      const before = c.messages.length;
      c.messages = A.merge(c.messages, fresh);
      // A note that disappeared from Web must not force every subsequent
      // update back to the top. An explicit rescan still retries it.
      if (!partial && retryFiles?.size)
        c.messages = c.messages.map((m) =>
          retryFiles.has(m.id) && missedMedia(m) ? { ...m, fileIssue: 'row' } : m,
        );
      if (!partial && opened.previewKey) c.previewKey = opened.previewKey;
      else delete c.previewKey;
      c.renderedRows = !partial;
      c.coverage = partial ? 'History gap · rescan' : coverage;
      c.lastWeb = partial ? '' : fresh.at(-1).id;
      const recent = fresh
        .filter((m) => !m.unknown)
        .slice(-32)
        .map((m) => m.id);
      c.recentWeb = [...new Set([...(c.recentWeb || []), ...recent])].slice(-32);
      const baseline = this.store.chats.find((chat) => chat.key === c.key);
      const unchanged =
        !rescan &&
        baseline &&
        before === c.messages.length &&
        baseline.messages.length === before &&
        baseline.coverage === c.coverage &&
        baseline.archived === c.archived &&
        baseline.phone === c.phone &&
        baseline.profileChecked === c.profileChecked &&
        baseline.previewKey === c.previewKey &&
        baseline.renderedRows === c.renderedRows &&
        baseline.lastWeb === c.lastWeb &&
        JSON.stringify(baseline.recentWeb) === JSON.stringify(c.recentWeb) &&
        c.messages.every(
          (m, i) =>
            m === baseline.messages[i] || JSON.stringify(m) === JSON.stringify(baseline.messages[i]),
        );
      const saved = unchanged ? baseline : await this.store.commit(c);
      return { ...A.summary(saved), added: saved.messages.length - before, downloaded, partial, issue };
    }
    async run(rescan = false, scope = null) {
      const r = this.report;
      const exclude = new Set(this.store.options.exclude);
      const single = scope === 'current';
      const picked = Array.isArray(scope) ? new Map(scope.map((item) => [choice(item), item])) : null;
      let archived = false;
      try {
        for (const which of single ? ['current'] : ['all', 'archived']) {
          if (this.stopped || (which === 'archived' && !archived)) break;
          if (picked && ![...picked.values()].some((item) => item.area === which)) {
            // An archive-only run can go straight to the Archived list.
            archived = which === 'all';
            continue;
          }
          let list;
          if (single) {
            this.update('Reading open chat…');
            list = { items: [await this.read('selected')] };
            r.listed = r.expected = 1;
          } else {
            list = await this.listing(which);
            archived = list.archived;
          }
          const savedNames = new Set(
            this.store.chats
              .filter((c) => c.source === 'web' && c.coverage !== 'Interrupted · retry')
              .map((c) => c.name),
          );
          // Check unread chats immediately, then unsaved chats. Don't keep
          // retrying previously failed rows ahead of new activity on every update.
          const queue = picked
            ? list.items.filter((t) => picked.delete(choice(t)))
            : list.items.slice();
          if (picked) {
            r.listed -= list.items.length - queue.length;
            r.expected = scope.length;
          }
          const failed = new Set(
            (this.store.last?.saved ? this.store.last.errors : []).map((e) => e.split(' · ')[0]),
          );
          const priority = (t) =>
            t.unread ? 0 : savedNames.has(t.name) ? 2 : failed.has(t.name) ? 3 : 1;
          if (!rescan) queue.sort((a, b) => priority(a) - priority(b));
          for (const [i, t] of queue.entries()) {
            if (this.stopped) break;
            if (!single && !picked && exclude.has(choice(t))) {
              r.skipped++;
              continue;
            }
            if (t.announcement && this.store.options.skipAnnouncements !== false) {
              r.announcements.push(t.name);
              continue;
            }
            // Explicit selections and rescans always inspect the actual messages.
            if (
              !single &&
              !picked &&
              !rescan &&
              alreadySaved(this.store.chats, t, this.store.options)
            ) {
              r.unchanged++;
              continue;
            }
            const label =
              (which === 'archived' ? 'Archived · ' : '') +
              (i + 1) +
              ' / ' +
              queue.length +
              ' · ' +
              t.name;
            this.active = new AbortController();
            this.canSkip(true);
            this.update(label);
            try {
              const result = await this.capture(t, rescan, label);
              if (!result) {
                r.announcements.push(t.name);
                continue;
              }
              r.results.push(result);
              r.saved++;
              r.added += result.added;
              r.downloaded += result.downloaded;
              if (result.partial) r.errors.push(t.name + ' · ' + result.issue + '.');
            } catch (e) {
              if (this.stopped) break;
              if (this.active) this.call('cancel').catch(() => {});
              if (this.active?.signal.aborted) {
                r.manual.push(t.name);
                continue;
              }
              r.failed++;
              r.errors.push(t.name + ' · ' + e.message);
              // A single conversation must not prevent the rest from being saved.
              // Only failures affecting the whole tab or archive stop the run.
              if (
                [
                  'NotAllowedError',
                  'QuotaExceededError',
                  'SecurityError',
                  'NoModificationAllowedError',
                ].includes(e.name) ||
                /WhatsApp Web closed|stopped responding|no tab with id|cannot access contents|changed in another|would remove|Incomplete file|disk full|not enough space|DayfileReader is not a function/i.test(
                  e.message,
                )
              )
                throw Error('Run paused. Check the folder and WhatsApp tab.');
            } finally {
              this.active = null;
              this.canSkip(false);
            }
          }
          if (which === 'archived' && !this.stopped) await this.read('back');
        }
        if (picked && !this.stopped)
          for (const t of picked.values()) {
            r.failed++;
            r.errors.push(t.name + ' · Selection changed. Choose this chat again.');
          }
      } catch (e) {
        if (!this.stopped && single && !r.listed) throw e;
        if (!this.stopped) r.errors.push(e.message);
      } finally {
        await this.close();
        r.stopped = this.stopped;
        r.ended = new Date().toISOString();
        if (!single || r.listed || this.stopped) {
          this.update('Saving index…');
          await this.store.finish(r);
        }
      }
      return r;
    }
  }
  async function addFiles(store, c, entries, update, messageId) {
    const incoming = [];
    const target = messageId && c.messages.find((m) => m.id === messageId);
    if (messageId && !target) throw Error('Message changed. Reload the folder.');
    const available = new Map(),
      linked = new Map();
    for (const m of c.messages) {
      for (const f of m.files || []) linked.set(f.path, m);
      if (m.name && !m.files?.some((f) => !f.missing && !f.preview)) {
        if (!available.has(m.name)) available.set(m.name, []);
        available.get(m.name).push(m);
      }
    }
    for (const [i, entry] of entries.entries()) {
      update('Saving file ' + (i + 1) + ' / ' + entries.length);
      const blob = await entry.open();
      const f = await store.put(c, blob, { name: entry.name });
      const ref = target || linked.get(f.path) || available.get(entry.name)?.shift();
      incoming.push(
        ref
          ? { ...ref, files: [f] }
          : {
              id: 'file:' + f.path,
              body: '',
              sender: '',
              at: '',
              kind: f.kind,
              name: f.name,
              files: [f],
            },
      );
    }
    return { ...c, messages: A.merge(c.messages, incoming) };
  }
  async function importChat(store, data, name, group, order, update) {
    const parsed = A.parseText(data.text, order);
    if (parsed.ambiguous) throw Error('Choose month first or day first for this export.');
    let c =
      store.chats.find((x) => x.source === 'export' && x.name === name && x.group === group) ||
      A.newChat(name, group, 'export');
    const counts = new Map();
    const rows = parsed.rows.map(({ at, body, sender }) => {
      const key = JSON.stringify([at, sender, body]);
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      const name =
        body.match(/^<attached:\s*(.+)>/i)?.[1] || body.match(/^(.+?)\s*\(file attached\)/i)?.[1] || '';
      const omitted = /^<?(?:media|audio|video|image|document|voice message|sticker) omitted>?$/i.test(
        body,
      );
      return {
        id: 'export:' + n + ':' + key,
        at,
        body,
        sender,
        name,
        kind: name ? A.kind(name) : omitted ? 'file' : '',
      };
    });
    c = { ...c, messages: A.merge(c.messages, rows), coverage: 'Phone export' };
    if (data.attachments.length && !c.updated) c = await store.commit(c);
    return addFiles(store, c, data.attachments, update);
  }
  Object.assign(A, { Backup, connectTab, choice, addFiles, importChat });
})();
