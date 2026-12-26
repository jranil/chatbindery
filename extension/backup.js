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
          if (location.origin !== 'https://web.whatsapp.com')
            return { error: 'WhatsApp Web closed.' };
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
      if (!offset && (!mime || mime === 'application/octet-stream'))
        detected = fileType(data, kind);
      chunks.push(new Blob([data]));
      offset += data.length;
    } while (offset < size);
    return new Blob(chunks, { type: detected || mime });
  }
  const { needsFile } = A;
  const queueItem = ({ name, area, duplicate, index }) => ({ name, area, duplicate, index });
  function validRun(run) {
    const strings = (list) =>
      Array.isArray(list) &&
      list.every((s) => {
        try {
          const id = JSON.parse(s);
          return (
            typeof s === 'string' &&
            Array.isArray(id) &&
            id.length === 3 &&
            [null, 'all', 'archived'].includes(id[0]) &&
            typeof id[1] === 'string'
          );
        } catch {
          return false;
        }
      });
    return (
      run?.active === true &&
      /^[a-f0-9-]{36}$/.test(run.id) &&
      strings(run.done) &&
      typeof run.rescan === 'boolean' &&
      typeof run.previews === 'boolean' &&
      ['all', 'current', 'picked', 'retry'].includes(run.mode) &&
      ['all', 'archived', 'current'].every((k) => !run.queue?.[k] || strings(run.queue[k])) &&
      !!run.queue &&
      typeof run.queue === 'object' &&
      !Array.isArray(run.queue) &&
      (run.mode === 'picked' || run.items == null) &&
      (run.mode !== 'picked' ||
        (Array.isArray(run.items) &&
          run.items.length > 0 &&
          run.items.every(
            (t) => typeof t?.name === 'string' && ['all', 'archived'].includes(t.area),
          )))
    );
  }
  function newRun(rescan, scope) {
    const mode = Array.isArray(scope)
      ? 'picked'
      : scope === 'current'
        ? 'current'
        : scope?.retry || scope === 'retry'
          ? 'retry'
          : 'all';
    return {
      active: true,
      id: crypto.randomUUID(),
      rescan,
      mode,
      done: [],
      queue: {},
      items: mode === 'picked' ? scope.map(queueItem) : undefined,
      previews: !!scope?.previews,
    };
  }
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
    if (
      options.profilePhones &&
      !c.group &&
      !c.phone &&
      !c.profileChecked &&
      !A.phoneNumber(c.name)
    )
      return false;
    return !c.messages.some(
      (m) =>
        m.cut || m.unknown || m.files?.some((f) => f.missing) || (options.files && A.retryable(m)),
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
      if (list.count > list.items.length) {
        A.record(this.report, 'listing');
        this.report.errors.push(
          which + ' · Found ' + list.items.length + ' of ' + list.count + ' rows. Check the list.',
        );
      }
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
    async attachment(c, row, progress, saved) {
      const signal = this.active.signal;
      const label = row.name || row.kind;
      this.update(progress + ' · ' + (row.downloadable ? 'Downloading ' : 'Saving ') + label);
      let blob;
      try {
        const readFile = () =>
          collect(this.read.bind(this), row.id, () => signal.aborted, row.kind);
        const upgradePreview =
          this.plan.mode === 'retry' &&
          row.preview &&
          saved?.files?.some((f) => f.preview && !f.missing);
        if (row.available && !row.downloadable && !upgradePreview) blob = await readFile();
        // A video player can expose a streaming URL that isn't a readable file.
        const retry =
          !blob &&
          row.available &&
          !row.downloadable &&
          ['video', 'voice', 'audio', 'document'].includes(row.kind);
        if (row.downloadable || retry || upgradePreview) {
          let ready = await this.read('download', {
            id: row.id,
            ...(row.albumIndex != null && { albumIndex: row.albumIndex }),
            retry: !!(retry || upgradePreview),
          });
          if (ready?.albumSize) row.albumSize = ready.albumSize;
          if (ready?.available && !(upgradePreview && ready.preview)) {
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
          } else if (row.available && row.preview && !upgradePreview) blob = await readFile();
          else row.fileIssue = ready?.issue || (ready?.preview ? 'unavailable' : 'read');
        }
      } catch (err) {
        signal.throwIfAborted();
        if (
          /WhatsApp Web closed|no tab with id|cannot access contents|stopped responding|session changed|Chat changed|selection changed/i.test(
            err.message,
          )
        )
          throw err;
        row.fileIssue = /timed out reading (download|chunk)/i.test(err.message) ? 'timeout' : 'read';
        return;
      }
      signal.throwIfAborted();
      if (!blob?.size) {
        row.fileIssue ||= 'read';
        return;
      }
      delete row.fileIssue;
      if (row.kind === 'file') row.kind = A.kind(row.name || '', blob.type);
      const lost = saved?.files?.filter((f) => f.missing && !f.preview);
      const expected = !row.preview && lost?.length === 1 ? A.expectedHash(lost[0]) : '';
      if (row.albumIndex != null && row.preview && expected) {
        row.fileIssue = 'unavailable';
        return;
      }
      const file = await this.store.put(c, blob, row, expected, signal);
      if (!file) {
        row.fileIssue = 'changed';
        return;
      }
      row.files = [file];
      row.name ||= row.files[0].name;
    }
    async album(c, row, progress, saved, checkpoint) {
      const slots = saved?.albumSize ? A.albumSlots(saved) : [];
      // The viewer may have reported more photos than the collapsed grid.
      row.albumSize = Math.max(row.albumSize, slots.length);
      const originals = this.plan.mode === 'retry' && this.plan.previews;
      // A saved file belongs to one tile only. Sequential reads keep blob
      // transfers and Download events scoped to a single item at a time.
      row.files = [];
      let attempted = false;
      try {
        for (let i = 0; i < row.albumSize; i++) {
          this.active.signal.throwIfAborted();
          const previous = slots[i];
          if (previous && !previous.missing && !(previous.preview && originals)) continue;
          attempted = true;
          const part = {
            id: row.id,
            kind: 'photo',
            albumIndex: i,
            downloadable: true,
            preview: !!previous?.preview,
            reuse: saved?.files,
          };
          await this.attachment(
            c,
            part,
            progress + ' · Album ' + (i + 1) + ' / ' + row.albumSize,
            previous && { files: [previous] },
          );
          if (part.albumSize > row.albumSize && part.albumSize <= 1000)
            row.albumSize = part.albumSize;
          const file = part.files?.[0];
          if (file) {
            row.files = [...row.files, { ...file, albumIndex: i }];
            await checkpoint();
          } else {
            row.fileIssue = part.fileIssue || 'unavailable';
            A.record(this.report, A.fileCause(row));
          }
        }
      } finally {
        if (attempted && !this.active.signal.aborted) await this.read('closeAlbum');
      }
    }
    async repair(chat, progress) {
      let c = chat;
      const targets = new Map(
        c.messages.filter((m) => A.retryable(m, this.plan.previews)).map((m) => [m.id, m]),
      );
      const total = targets.size;
      this.report.targets += total;
      const changes = new Map();
      let downloaded = 0,
        recovered = 0,
        stalled = 0,
        previous;
      const visited = new Set();
      this.flush = async () => {
        if (!changes.size) return;
        c = await this.store.commit({
          ...c,
          messages: c.messages.map((m) => changes.get(m.id) || m),
        });
        changes.clear();
      };
      for (let page = 0; targets.size && page < 5000; page++) {
        let snap = await this.read('page', page > 0);
        if (!snap.data.length) snap = await this.read('page', 'retry');
        const before = visited.size;
        for (const m of snap.data) {
          visited.add(m.id);
          const saved = targets.get(m.id);
          if (!saved || m.unknown || m.kind === 'view once') continue;
          this.active.signal.throwIfAborted();
          if (m.albumSize) {
            const patch = { ...saved, kind: 'album', albumSize: m.albumSize };
            const save = () => {
              const [next] = A.merge([saved], [patch]);
              changes.set(m.id, next);
              return next;
            };
            await this.album(c, patch, progress, saved, async () => {
              save();
              if (++downloaded % 8 === 0) await this.flush();
            });
            const next = save();
            targets.delete(m.id);
            if (!A.retryable(next, this.plan.previews)) recovered++;
            continue;
          }
          if (saved.albumSize) continue;
          const row = { ...m, kind: m.kind || saved.kind, name: m.name || saved.name };
          if (row.downloadable || row.available) await this.attachment(c, row, progress, saved);
          // Only merge attachment fields for an exact archived ID. Leave text, dates,
          // coverage, preview keys and the incremental update boundary untouched.
          const patch = { ...saved, fileIssue: row.fileIssue || 'unavailable' };
          if (row.files?.length) {
            patch.files = row.files;
            patch.name ||= row.name;
            downloaded++;
          }
          const [next] = A.merge([saved], [patch]);
          changes.set(m.id, next);
          targets.delete(m.id);
          if (!needsFile(next)) recovered++;
          else A.record(this.report, A.fileCause(patch));
          if (changes.size >= 8) await this.flush();
          this.active.signal.throwIfAborted();
        }
        this.update(progress + ' · ' + (total - targets.size) + ' / ' + total + ' files');
        stalled =
          previous != null && snap.pos >= previous && visited.size === before ? stalled + 1 : 0;
        previous = snap.pos;
        if (!snap.data.length || stalled >= 3) {
          if (targets.size) A.record(this.report, 'history');
          break;
        }
        if (snap.atEnd) break;
      }
      this.active.signal.throwIfAborted();
      for (const m of targets.values()) {
        changes.set(m.id, { ...m, fileIssue: 'row' });
        A.record(this.report, 'row');
      }
      this.canSkip(false);
      this.active = null;
      await this.flush();
      this.report.recovered += recovered;
      this.report.unresolved += total - recovered;
      return { ...A.summary(c), added: 0, downloaded, partial: false };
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
      if (this.plan.mode === 'retry') return this.repair(this.repairs.get(t.name), progress);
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
      let head,
        frontier,
        jump,
        resumeFrom,
        currentBatch = [],
        savedAt = 0;
      const checkpoint = async (rows) => {
        if (!c || !rows.length) return;
        const draft = await this.store.commit({
          ...c,
          messages: A.merge(c.messages, rows),
          renderedRows: false,
          coverage: 'Interrupted · retry',
          lastWeb: '',
          checkpoint: {
            run: this.plan.id,
            head,
            frontier: !disjoint && !pending.size ? frontier : undefined,
            boundary: boundary && [...boundary],
            coverage: c.coverage,
            renderedRows: c.renderedRows,
            files: this.store.options.files,
          },
        });
        // Keep the original baseline for counts and incremental stop conditions.
        c.dir = draft.dir;
        c.updated = draft.updated;
        c.transcriptHash = draft.transcriptHash;
        savedAt = downloaded;
      };
      this.flush = () => checkpoint(freshRows(currentBatch));
      for (let page = 0; page < 5000; page++) {
        if (this.stopped) throw Error('Stopped');
        let snap = jump;
        jump = null;
        if (!snap) snap = await this.read('page', page > 0);
        if (!snap.data.length) snap = await this.read('page', 'retry');
        const batch = (currentBatch = snap.data);
        if (!batch.length) {
          if (seen.size) break;
          if (snap.phone) throw Error('Older history on phone, no messages loaded');
          if (snap.pending?.length) throw Error('Message rows did not load');
          throw Error('No readable messages on the web');
        }
        if (!c) {
          const old = A.findChat(this.store.chats, t, batch);
          if (old && this.store.damaged.has(old.key))
            throw Error('Transcript checksum mismatch. Restore messages.json before updating.');
          c = old ? { ...old } : this.store.startChat(t, group || batch.some((m) => m.group));
          head = batch.map((m) => m.id).slice(-12);
          if (!t.openChat) c.archived = t.area === 'archived';
          existing = new Map(c.messages.map((m) => [m.id, m]));
          // Older versions stored an album as a single photo. Check those
          // rows once for explicitly selected chats, even past the last backup.
          const checkPhotos = !c.albumsChecked && (t.openChat || this.plan.mode === 'picked');
          if (this.store.options.files)
            retryFiles = new Set(
              c.messages
                .filter(
                  (m) =>
                    (checkPhotos && m.kind === 'photo') ||
                    (A.retryable(m) && (t.openChat || missedMedia(m))),
                )
                .map((m) => m.id),
            );
          // A deleted last message must not force a full scan. Use real, recent
          // web IDs, never timestamps, pending rows or manually attached files.
          const draft = c.coverage === 'Interrupted · retry';
          const legacy = c.renderedRows == null && c.messages.some((m) => m.unknown);
          const cp = c.checkpoint;
          if (draft && cp?.run === this.plan.id && cp.files === this.store.options.files) {
            if (
              Array.isArray(cp.head) &&
              Array.isArray(cp.frontier?.anchors) &&
              cp.frontier.anchors.some((id) => existing.has(id))
            )
              resumeFrom = cp;
            if (!rescan && Array.isArray(cp.boundary)) boundary = new Set(cp.boundary);
            c.coverage = cp.coverage;
            c.renderedRows = cp.renderedRows;
          } else if (!rescan && !draft && !legacy && old) {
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
        if (
          !c.updated &&
          this.store.options.files &&
          batch.some((m) => m.available || m.downloadable)
        )
          await checkpoint(freshRows(batch));
        for (const m of batch) {
          this.active.signal.throwIfAborted();
          pending.delete(m.id);
          retryFiles?.delete(m.id);
          const saved = existing.get(m.id);
          const prior = seen.get(m.id);
          if (prior && m.unknown && (prior.body || prior.kind || prior.files?.length)) continue;
          const row = { ...prior, ...m };
          if (prior?.albumSize && prior.albumSize > (row.albumSize || 0)) {
            row.albumSize = prior.albumSize;
            row.kind = 'album';
          }
          if (prior?.body && (!m.body || (m.cut && !prior.cut))) {
            row.body = prior.body;
            row.cut = prior.cut;
          }
          if (!m.sender && prior?.sender) row.sender = prior.sender;
          if (m.albumSize && !attempted.has(m.id)) {
            attempted.add(m.id);
            if (!this.store.options.files) row.fileIssue = 'disabled';
            else {
              seen.set(m.id, row);
              await this.album(c, row, progress, saved, async () => {
                if (++downloaded - savedAt >= 8) await checkpoint(freshRows(batch));
              });
            }
          } else if (
            this.store.options.files &&
            (m.available || m.downloadable) &&
            !saved?.albumSize &&
            m.kind !== 'view once' &&
            !attempted.has(m.id) &&
            !saved?.files?.some((f) => !f.missing && (!f.preview || (m.preview && !m.downloadable)))
          ) {
            attempted.add(m.id);
            await this.attachment(c, row, progress, saved);
            if (
              row.kind === 'document' &&
              row.fileIssue === 'timeout' &&
              (saved?.fileIssue === 'timeout' || saved?.fileIssue === 'retry-timeout')
            )
              row.fileIssue = 'retry-timeout';
            if (row.files) downloaded++;
            else A.record(this.report, A.fileCause(row));
          }
          if (!this.store.options.files && needsFile(row) && !saved?.files?.length)
            row.fileIssue = 'disabled';
          if (prior?.files && !m.name) row.name = prior.name;
          if (!m.stamp && prior?.stamp) row.stamp = prior.stamp;
          if (!row.day && prior?.day) row.day = prior.day;
          seen.set(m.id, row);
          this.active.signal.throwIfAborted();
          if (downloaded - savedAt >= 8) await checkpoint(freshRows(batch));
        }
        currentBatch = [];
        frontier = { anchors: batch.slice(0, 4).map((m) => m.id), distance: snap.distance };
        this.update(
          progress + ' · ' + seen.size.toLocaleString() + ' messages · page ' + (page + 1),
        );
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
        if ((page + 1) % 10 === 0) await checkpoint(freshRows());
        previous = { ids: new Set(order), pos: snap.pos };
        if (resumeFrom && order.some((id) => resumeFrom.head.includes(id))) {
          const marker = resumeFrom.frontier;
          resumeFrom = null;
          if (!order.some((id) => marker.anchors.includes(id))) {
            this.update(progress + ' · Finding checkpoint…');
            const found = await this.read('checkpoint', marker);
            if (found?.data?.some((m) => marker.anchors.includes(m.id))) {
              jump = found;
              previous = null;
            } else A.record(this.report, 'anchor');
          }
        }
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
          A.record(this.report, 'profile');
        }
      }
      this.active.signal.throwIfAborted();
      this.canSkip(false);
      this.active = null;
      this.flush = null;
      delete c.checkpoint;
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
      if (
        !partial &&
        this.store.options.files &&
        (!boundary || rescan || t.openChat || this.plan.mode === 'picked')
      )
        c.albumsChecked = true;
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
        !baseline.checkpoint &&
        before === c.messages.length &&
        baseline.messages.length === before &&
        baseline.coverage === c.coverage &&
        baseline.archived === c.archived &&
        baseline.phone === c.phone &&
        baseline.profileChecked === c.profileChecked &&
        baseline.albumsChecked === c.albumsChecked &&
        baseline.previewKey === c.previewKey &&
        baseline.renderedRows === c.renderedRows &&
        baseline.lastWeb === c.lastWeb &&
        JSON.stringify(baseline.recentWeb) === JSON.stringify(c.recentWeb) &&
        c.messages.every(
          (m, i) =>
            m === baseline.messages[i] ||
            JSON.stringify(m) === JSON.stringify(baseline.messages[i]),
        );
      const saved = unchanged ? baseline : await this.store.commit(c);
      return {
        ...A.summary(saved),
        added: saved.messages.length - before,
        downloaded,
        partial,
        issue,
      };
    }
    async run(rescan = false, scope = null) {
      const r = this.report;
      const exclude = new Set(this.store.options.exclude);
      const resume = scope === 'resume';
      const plan = (this.plan = resume
        ? structuredClone(this.store.resume)
        : newRun(rescan, scope));
      if (resume && !validRun(plan)) {
        await this.close();
        throw Error('No interrupted backup. Reload the folder.');
      }
      rescan = plan.rescan;
      Object.assign(r, { mode: plan.mode, resumed: resume, rescan });
      const single = plan.mode === 'current';
      const retry = plan.mode === 'retry';
      const picked = plan.items ? new Map(plan.items.map((item) => [choice(item), item])) : null;
      const done = new Set(plan.done);
      const listedRepairs = new Set();
      const completed = async (t) => {
        done.add(choice(t));
        plan.done = [...done];
        await this.store.saveRun(plan);
      };
      let archived = false,
        finished = false;
      try {
        if (retry) {
          if (!this.store.options.files) throw Error('Turn on downloads in Backup options.');
          Object.assign(r, { retry: true, targets: 0, recovered: 0, unresolved: 0, unlisted: [] });
          this.repairs = new Map();
          const web = this.store.chats.filter((c) => c.source === 'web');
          for (const c of web) {
            if (!c.messages.some((m) => A.retryable(m, plan.previews))) continue;
            if (this.store.damaged.has(c.key)) {
              r.errors.push(c.name + ' · Transcript checksum mismatch. Restore messages.json.');
              A.record(r, 'transcript');
              continue;
            }
            if (web.some((other) => other !== c && other.name === c.name)) {
              r.errors.push(c.name + ' · Duplicate name. Back up the open chat.');
              A.record(r, 'selection');
              continue;
            }
            this.repairs.set(c.name, c);
          }
          if (!this.repairs.size) {
            finished = true;
            return r;
          }
        }
        if (!single && !resume) await this.store.saveRun(plan);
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
          let queue = picked
            ? list.items.filter((t) => picked.delete(choice(t)))
            : retry
              ? list.items.filter((t) => this.repairs.has(t.name))
              : list.items.slice();
          if (picked) {
            r.listed -= list.items.length - queue.length;
            r.expected = plan.items.length;
          }
          const failed = new Set(
            (this.store.last?.saved ? this.store.last.errors : []).map((e) => e.split(' · ')[0]),
          );
          const priority = (t) =>
            t.unread ? 0 : savedNames.has(t.name) ? 2 : failed.has(t.name) ? 3 : 1;
          if (!rescan) queue.sort((a, b) => priority(a) - priority(b));
          if (plan.queue[which]) {
            const ordered = new Map(plan.queue[which].map((id, i) => [id, i]));
            if (single && !ordered.has(choice(queue[0])))
              throw Error('Open the original chat before resuming.');
            const live = new Set(queue.map(choice));
            if (
              !retry &&
              !picked &&
              [...ordered.keys()].some((id) => !done.has(id) && !live.has(id))
            ) {
              r.errors.push('Some chats moved or disappeared. Check the chat list.');
              A.record(r, 'selection');
            }
            queue = queue
              .filter((t) => ordered.has(choice(t)) && !done.has(choice(t)))
              .sort((a, b) => ordered.get(choice(a)) - ordered.get(choice(b)));
          } else {
            plan.queue[which] = queue.map(choice);
            await this.store.saveRun(plan);
          }
          for (const [i, t] of queue.entries()) {
            if (this.stopped) break;
            if (retry) listedRepairs.add(t.name);
            if ((retry || resume) && t.duplicate) {
              r.errors.push(t.name + ' · Duplicate name. Back up the open chat.');
              A.record(r, 'selection');
              continue;
            }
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
              !retry &&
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
            this.flush = null;
            this.canSkip(true);
            this.update(label);
            try {
              const result = await this.capture(t, rescan, label);
              if (!result) {
                r.announcements.push(t.name);
                await completed(t);
                continue;
              }
              r.results.push(result);
              r.saved++;
              r.added += result.added;
              r.downloaded += result.downloaded;
              if (result.partial) {
                r.errors.push(t.name + ' · ' + result.issue + '.');
                A.record(r, 'history');
              }
              await completed(t);
            } catch (e) {
              if (this.active && this.flush) await this.flush();
              if (this.stopped) break;
              if (this.active) this.call('cancel').catch(() => {});
              if (this.active?.signal.aborted) {
                r.manual.push(t.name);
                await completed(t);
                continue;
              }
              r.failed++;
              r.errors.push(t.name + ' · ' + e.message);
              A.record(r, A.classify(e));
              // A single conversation must not prevent the rest from being saved.
              // Only failures affecting the whole tab or archive stop the run.
              if (
                [
                  'NotAllowedError',
                  'QuotaExceededError',
                  'SecurityError',
                  'NoModificationAllowedError',
                ].includes(e.name) ||
                /WhatsApp Web closed|stopped responding|no tab with id|cannot access contents|changed in another|would remove|Incomplete file|write verification|disk full|not enough space|DayfileReader is not a function/i.test(
                  e.message,
                )
              )
                throw Error('Run paused. Check the folder and WhatsApp tab.');
            } finally {
              this.active = null;
              this.flush = null;
              this.canSkip(false);
            }
          }
          if (which === 'archived' && !this.stopped) await this.read('back');
          if (retry && listedRepairs.size === this.repairs.size) break;
        }
        if (picked && !this.stopped)
          for (const t of picked.values()) {
            r.failed++;
            A.record(r, 'selection');
            r.errors.push(t.name + ' · Selection changed. Choose this chat again.');
          }
        if (retry && !this.stopped) {
          const completedNames = new Set([...done].map((id) => JSON.parse(id)[1]));
          for (const name of this.repairs.keys()) {
            if (listedRepairs.has(name) || completedNames.has(name)) continue;
            // Clearing WhatsApp does not remove a local archive. No transfer
            // was attempted for a chat that is no longer on the live list.
            r.unlisted.push(name);
            A.record(r, 'unlisted');
          }
        }
        finished = !this.stopped;
      } catch (e) {
        if (!this.stopped && single && !r.listed) throw e;
        if (!this.stopped) {
          r.errors.push(e.message);
          if (!e.message.startsWith('Run paused.')) A.record(r, A.classify(e));
        }
      } finally {
        await this.close();
        r.stopped = this.stopped;
        r.ended = new Date().toISOString();
        if (!single || r.listed || this.stopped) {
          this.update('Saving index…');
          await this.store.finish(r);
          if (finished) await this.store.saveRun(null);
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
        body.match(/^<attached:\s*(.+)>/i)?.[1] ||
        body.match(/^(.+?)\s*\(file attached\)/i)?.[1] ||
        '';
      const omitted =
        /^<?(?:media|audio|video|image|document|voice message|sticker) omitted>?$/i.test(body);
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
  Object.assign(A, { Backup, connectTab, choice, addFiles, importChat, validRun });
})();
