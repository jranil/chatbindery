(() => {
  'use strict';
  const A = Archive;
  const choice = (t) => JSON.stringify([t.area, t.name, t.duplicate ? t.index : null]);
  async function connectTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url?.startsWith('https://web.whatsapp.com/'))
      throw Error('Open WhatsApp Web in the active tab, then use the side panel.');
    const target = { tabId: tab.id };
    await chrome.scripting.executeScript({ target, files: ['reader.js'] });
    const call = async (op, data = null) => {
      const [response] = await chrome.scripting.executeScript({
        target,
        func: async (op, arg) => {
          if (location.origin !== 'https://web.whatsapp.com') return { error: 'WhatsApp Web closed.' };
          try {
            return { value: await globalThis.DayfileReader(op, arg) };
          } catch (e) {
            return { error: e.message };
          }
        },
        args: [op, data],
      });
      if (!response?.result || response.result.error)
        throw Error(response?.result?.error || 'WhatsApp stopped responding.');
      return response.result.value;
    };
    call.onVisibility = (callback) => {
      const listen = (message, sender) => {
        if (sender.tab?.id === tab.id && message?.type === 'dayfile-visibility')
          callback(message.hidden);
      };
      chrome.runtime.onMessage.addListener(listen);
      return () => chrome.runtime.onMessage.removeListener(listen);
    };
    return call;
  }
  async function collect(call, id, stop) {
    let offset = 0,
      blob,
      size;
    do {
      if (stop()) throw Error('Stopped');
      const part = await call('chunk', { id, offset });
      if (!part?.encoded || !Number.isSafeInteger(part.size) || part.size < 1) return null;
      if (!blob) {
        blob = new Blob([], { type: part.mime });
        size = part.size;
      }
      if (size !== part.size) return null;
      const data = Uint8Array.from(atob(part.encoded), (c) => c.charCodeAt(0));
      blob = new Blob([blob, data], { type: blob.type });
      offset += data.length;
    } while (offset < size);
    return blob.size === size ? blob : null;
  }
  class Backup {
    constructor(store, call, update, canSkip = () => {}) {
      this.store = store;
      this.call = call;
      this.hidden = false;
      this.update = (label) => {
        this.label = label;
        if (!this.hidden) update(label);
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
        announcements: [],
        manual: [],
        failed: 0,
        saved: 0,
        added: 0,
        results: [],
        errors: [],
      };
    }
    stop() {
      this.stopped = true;
      this.session.abort();
      this.active?.abort();
      this.call('stop').catch(() => {});
    }
    async close() {
      this.unsubscribe?.();
      const done = this.call('end').catch(() => {});
      // A frozen tab may not execute any scripts until it is foregrounded.
      if (!this.stopped || !this.hidden) await done;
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
        abort = () => reject(Error('Skipped by user.'));
        signal.addEventListener('abort', abort, { once: true });
        this.watchRead = () => {
          clearTimeout(timer);
          // Listing scrolls the entire sidebar and can take minutes.
          if (!this.hidden && op !== 'list')
            timer = setTimeout(() => reject(Error('Timed out reading ' + op + '.')), this.readTimeout);
        };
        this.watchRead();
      });
      try {
        return await Promise.race([this.call(op, data), interrupt]);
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
    async capture(t, rescan, progress) {
      const { group, announcement } = await this.read('open', {
        ...t,
        skipAnnouncements: this.store.options.skipAnnouncements !== false,
      });
      if (announcement) return null;
      let c,
        existing,
        previous,
        coverage = '',
        phone = false,
        stalled = 0,
        repair = false,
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
          c.archived = t.area === 'archived';
          repair = c.renderedRows === false || (!c.renderedRows && c.messages.some((m) => m.unknown));
          existing = new Map(c.messages.map((m) => [m.id, m]));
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
        if (!c.updated && this.store.options.files && batch.some((m) => m.available))
          await checkpoint(freshRows(batch));
        for (const m of batch) {
          this.active.signal.throwIfAborted();
          pending.delete(m.id);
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
            m.available &&
            !attempted.has(m.id) &&
            !saved?.files?.some((f) => !f.missing)
          ) {
            attempted.add(m.id);
            this.update(progress + ' · Saving ' + m.kind);
            const blob = await collect(this.read.bind(this), m.id, () => this.stopped);
            if (blob) row.files = [await this.store.put(c, blob, m)];
          }
          if (!m.stamp && prior?.stamp) row.stamp = prior.stamp;
          if (!row.day && prior?.day) row.day = prior.day;
          seen.set(m.id, row);
        }
        this.update(progress + ' · ' + seen.size.toLocaleString() + ' messages · page ' + (page + 1));
        phone ||= snap.phone;
        if (!rescan && !repair && c.lastWeb && seen.has(c.lastWeb)) {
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
      this.canSkip(false);
      this.active = null;
      const issue = disjoint
        ? 'Pages did not overlap'
        : pending.size
          ? pending.size + (pending.size === 1 ? ' message' : ' messages') + ' did not load'
          : !coverage
            ? 'Scroll stopped before the top'
            : '';
      const partial = !!issue;
      const fresh = freshRows();
      const before = c.messages.length;
      c.messages = A.merge(c.messages, fresh);
      c.renderedRows = !partial;
      c.coverage = partial ? 'History gap · rescan' : coverage;
      c.lastWeb = partial ? '' : fresh.at(-1).id;
      const saved = await this.store.commit(c);
      return { ...A.summary(saved), added: saved.messages.length - before, partial, issue };
    }
    async run(rescan = false) {
      const r = this.report;
      const exclude = new Set(this.store.options.exclude);
      let archived = false;
      try {
        for (const which of ['all', 'archived']) {
          if (this.stopped || (which === 'archived' && !archived)) break;
          const list = await this.listing(which);
          archived = list.archived;
          const savedNames = new Set(
            this.store.chats
              .filter((c) => c.source === 'web' && c.coverage !== 'Interrupted · retry')
              .map((c) => c.name),
          );
          // Prioritize unfinished work after an interrupted run, then update prior chats.
          const queue = list.items.slice();
          if (!rescan)
            queue.sort((a, b) => Number(savedNames.has(a.name)) - Number(savedNames.has(b.name)));
          for (const [i, t] of queue.entries()) {
            if (this.stopped) break;
            if (exclude.has(choice(t))) {
              r.skipped++;
              continue;
            }
            if (t.announcement && this.store.options.skipAnnouncements !== false) {
              r.announcements.push(t.name);
              continue;
            }
            const label =
              (which === 'archived' ? 'Archived · ' : '') +
              (i + 1) +
              ' / ' +
              list.items.length +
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
      } catch (e) {
        if (!this.stopped) r.errors.push(e.message);
      } finally {
        await this.close();
        r.stopped = this.stopped;
        r.ended = new Date().toISOString();
        this.update('Writing offline search…');
        await this.store.finish(r);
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
