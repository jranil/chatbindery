(() => {
  'use strict';
  const A = Archive;
  // Only the directory handle lives in browser storage. No archive database.
  async function remember(handle) {
    const db = await new Promise((resolve, reject) => {
      const r = indexedDB.open('dayfile-folder-3');
      r.onupgradeneeded = () => r.result.createObjectStore('handles');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('handles', handle ? 'readwrite' : 'readonly');
        const s = tx.objectStore('handles');
        const req = handle ? s.put(handle, 'folder') : s.get('folder');
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }
  async function read(dir, name) {
    if (!A.safePart(name)) throw Error('Invalid file name.');
    try {
      return await (await dir.getFileHandle(name)).getFile();
    } catch (e) {
      if (e.name === 'NotFoundError') return null;
      throw e;
    }
  }
  async function json(dir, name) {
    const file = await read(dir, name);
    if (!file) return null;
    if (!file.size) throw Error('Empty ' + dir.name + '/' + name + '. Check this folder.');
    try {
      return JSON.parse(await file.text());
    } catch {
      throw Error('Cannot read ' + dir.name + '/' + name + '. Check this folder.');
    }
  }
  async function write(dir, name, data) {
    if (!A.safePart(name)) throw Error('Invalid file name.');
    const file = await dir.getFileHandle(name, { create: true });
    const w = await file.createWritable();
    const blob =
      data instanceof Blob
        ? data
        : new Blob([typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n']);
    try {
      await w.write(blob);
      await w.close();
    } catch (e) {
      await w.abort().catch(() => {});
      throw e;
    }
    if ((await file.getFile()).size !== blob.size) throw Error('Incomplete file · ' + name);
  }
  async function sub(root, part, create = false) {
    if (!A.safePart(part)) throw Error('Invalid folder path.');
    try {
      return await root.getDirectoryHandle(part, { create });
    } catch (e) {
      if (!create && e.name === 'NotFoundError') return null;
      throw e;
    }
  }
  const format = 'dayfile.folder.3';
  // Hash the serialized transcript without the checksum field itself. A JSON
  // reformat or a different line ending must not change the result.
  const transcriptHash = (chat, signal) => {
    const { transcriptHash: ignored, ...data } = chat;
    return A.fileHash(new Blob([JSON.stringify(data)]), () => signal?.throwIfAborted());
  };
  function mark(f, issue) {
    delete f.damage;
    delete f.missing;
    delete f.unverified;
    if (issue === 'unverified') f.unverified = true;
    else if (issue) {
      f.missing = true;
      if (issue !== 'missing') f.damage = issue;
    }
  }
  function inspect(f, file, hash) {
    if (!file) return 'missing';
    if (file.size !== f.size) return 'size';
    const expected = A.expectedHash(f);
    if (!expected) return 'unverified';
    if (hash && !hash.startsWith(expected)) return 'checksum';
    return '';
  }
  // Retry path validation errors only. Permission and disk errors must surface.
  const invalidName = (e) =>
    e.name === 'TypeError' ||
    e.name === 'EncodingError' ||
    /name is not allowed|invalid (?:file|directory) name/i.test(e.message);
  const extFor = (mime) =>
    ({
      'image/jpeg': 'jpg',
      'image/heic': 'heic',
      'image/heif': 'heif',
      'image/webp': 'webp',
      'image/png': 'png',
      'image/gif': 'gif',
      'image/avif': 'avif',
      'video/mp4': 'mp4',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'audio/mpeg': 'mp3',
      'audio/mp3': 'mp3',
      'audio/aac': 'aac',
      'audio/flac': 'flac',
      'audio/x-m4a': 'm4a',
      'video/3gpp': '3gp',
      'video/x-matroska': 'mkv',
      'application/zip': 'zip',
      'text/plain': 'txt',
      'audio/wav': 'wav',
      'audio/mp4': 'm4a',
      'audio/ogg': 'ogg',
      'audio/webm': 'webm',
      'audio/opus': 'opus',
      'application/pdf': 'pdf',
    })[mime.split(';')[0].trim().toLowerCase()] || 'bin';
  class Store {
    constructor(root) {
      this.root = root;
      this.chats = [];
      this.options = {
        exclude: [],
        order: 'auto',
        profilePhones: true,
        files: true,
        skipAnnouncements: true,
      };
      this.notes = [];
      this.incomplete = new Set();
      this.dirty = new Set();
      this.damaged = new Set();
    }
    static async connect(parent) {
      const name = 'ChatBindery Archive';
      const legacy = 'Dayfile Archive';
      const root = [name, legacy].includes(parent.name)
        ? parent
        : (await sub(parent, name)) ||
          (await sub(parent, legacy)) ||
          (await sub(parent, name, true));
      const marker = await json(root, 'dayfile.json');
      if (!marker) {
        for await (const _ of root.values())
          throw Error('The archive folder is already in use. Choose another folder.');
        await write(root, 'dayfile.json', { format, created: new Date().toISOString() });
      } else if (marker.format !== format)
        throw Error('Different archive format. Choose another folder.');
      const store = new Store(root);
      await store.load();
      return store;
    }
    async load(signal) {
      const chats = [];
      this.notes = [];
      this.incomplete.clear();
      this.dirty.clear();
      this.damaged.clear();
      const prefs = await json(this.root, 'options.json');
      if (prefs) {
        if (!Array.isArray(prefs.exclude)) throw Error('Invalid options.json');
        this.options = { ...this.options, ...prefs };
        delete this.options.layout;
      }
      for (const kind of ['Chats', 'Groups']) {
        const folder = await sub(this.root, kind);
        if (!folder) continue;
        for await (const dir of folder.values()) {
          signal?.throwIfAborted();
          if (dir.kind !== 'directory') continue;
          const data = await json(dir, 'messages.json');
          if (!data) {
            // A previous scan could write binaries before its first transcript.
            // Only consider generated paths containing the expected files folder.
            let recoverable = / - [a-f0-9]{8}-[a-f0-9]$/.test(dir.name);
            for await (const child of dir.values()) {
              if (child.kind !== 'directory' || child.name !== 'files') recoverable = false;
            }
            if (recoverable) this.incomplete.add(kind + '/' + dir.name);
            else this.notes.push('No messages.json · ' + dir.name);
            continue;
          }
          const c = A.validate(data, kind + '/' + dir.name);
          if (c.transcriptHash != null && c.transcriptHash !== (await transcriptHash(c, signal))) {
            this.damaged.add(c.key);
            this.notes.push('Transcript checksum mismatch · ' + c.dir + '/messages.json');
          }
          if (chats.some((item) => item.key === c.key))
            throw Error('Duplicate chat directory · ' + dir.name);
          const files = await sub(dir, 'files');
          for (const m of c.messages)
            for (const f of m.files || []) {
              signal?.throwIfAborted();
              const file = files && (await read(files, f.path));
              // Size alone cannot clear a previously detected checksum failure.
              const restored = file && file.size === f.size && (f.missing || f.damage);
              const issue = inspect(
                f,
                file,
                restored ? await A.fileHash(file, () => signal?.throwIfAborted()) : '',
              );
              if (
                issue !== (f.damage || (f.missing ? 'missing' : f.unverified ? 'unverified' : ''))
              )
                this.dirty.add(c.key);
              mark(f, issue);
            }
          chats.push(c);
        }
      }
      signal?.throwIfAborted();
      this.chats = chats.sort((a, b) => b.updated.localeCompare(a.updated));
      this.last = null;
      this.resume = null;
      this.verification = null;
      // Damaged optional reports must never prevent access to transcripts.
      for (const key of ['resume', 'verification', 'last-run']) {
        try {
          const value = await json(this.root, key + '.json');
          if (key === 'last-run' && value) {
            if (
              !Array.isArray(value.results) ||
              !value.results.every((s) => typeof s?.name === 'string') ||
              !['errors', 'manual', 'announcements', 'unlisted'].every((k) => {
                const list = value[k] ?? [];
                return Array.isArray(list) && list.every((v) => typeof v === 'string');
              })
            )
              throw Error('Invalid last-run.json. Run details unavailable.');
            this.last = { ...value, errors: value.errors || [] };
          } else if (key === 'resume' && value?.active) {
            if (!A.validRun(value)) throw Error('Invalid resume.json. Start a new backup.');
            this.resume = value;
          } else if (key === 'verification' && value?.ended) this.verification = value;
        } catch (err) {
          this.notes.push(err.message);
        }
      }
    }
    async saveRun(run) {
      await write(this.root, 'resume.json', run || { active: false });
      this.resume = run ? structuredClone(run) : null;
    }
    async verify(progress = () => {}, signal) {
      const result = {
        checked: 0,
        verified: 0,
        missing: 0,
        corrupt: 0,
        unverified: 0,
        transcripts: 0,
        damagedTranscripts: 0,
        legacyTranscripts: 0,
      };
      const check = () => signal?.throwIfAborted();
      let changed = false;
      try {
        for (const c of this.chats) {
          check();
          const folder = await this.folder(c);
          const saved = await json(folder, 'messages.json');
          if (!saved || saved.updated !== c.updated || saved.key !== c.key)
            throw Error('Archive changed in another window. Reload the folder.');
          const hash = await transcriptHash(saved, signal);
          if (
            (saved.transcriptHash != null && saved.transcriptHash !== hash) ||
            (c.transcriptHash != null && c.transcriptHash !== hash)
          ) {
            this.damaged.add(c.key);
            result.damagedTranscripts++;
            continue;
          }
          this.damaged.delete(c.key);
          if (saved.transcriptHash) result.transcripts++;
          else result.legacyTranscripts++;
          const dir = await sub(folder, 'files');
          const paths = new Map();
          let dirty = this.dirty.has(c.key) || !saved.transcriptHash;
          const messages = [];
          for (const m of c.messages) {
            if (!m.files?.length) {
              messages.push(m);
              continue;
            }
            const files = [];
            for (const f of m.files) {
              check();
              if (!paths.has(f.path)) {
                progress('Checking file ' + (result.checked + 1) + ' · ' + c.name);
                const file = dir && (await read(dir, f.path));
                const hash = file ? await A.fileHash(file, check) : '';
                paths.set(f.path, { file, hash });
                result.checked++;
              }
              const entry = paths.get(f.path);
              const issue = inspect(f, entry.file, entry.hash);
              const next = { ...f };
              mark(next, issue);
              if (!issue) next.hash = entry.hash;
              dirty ||= JSON.stringify(next) !== JSON.stringify(f);
              files.push(next);
              const state = next.damage ? 'corrupt' : issue || 'verified';
              if (!entry.state || state === 'corrupt') entry.state = state;
            }
            messages.push({ ...m, files });
          }
          check();
          for (const entry of paths.values()) result[entry.state]++;
          if (dirty) {
            await this.commit({ ...c, messages });
            changed = true;
          }
        }
        check();
        result.ended = new Date().toISOString();
        await write(this.root, 'verification.json', result);
        this.verification = result;
        return result;
      } finally {
        if (changed) await this.finish();
      }
    }
    startChat(t, group) {
      const c = A.newChat(t.name, group);
      if (t.duplicate) return c;
      const matches = [...this.incomplete].filter(
        (path) => path.slice(0, -10) === c.dir.slice(0, -10),
      );
      if (matches.length === 1) {
        c.dir = matches[0];
        c.key = c.dir.slice(-10) + c.key.slice(10);
      }
      return c;
    }
    async folder(c, create = false) {
      const [kind, name] = c.dir.split('/');
      if (!['Chats', 'Groups'].includes(kind) || !A.safePart(name))
        throw Error('Invalid conversation path.');
      const parent = await sub(this.root, kind, create);
      try {
        return await sub(parent, name, create);
      } catch (e) {
        if (!create || c.updated || !invalidName(e)) throw e;
        // Never move or rename an existing archive during an update.
        const fallback = 'chat-' + c.key;
        const dir = await sub(parent, fallback, true);
        c.dir = kind + '/' + fallback;
        return dir;
      }
    }
    async binary(c, meta) {
      if (meta.damage) throw Error('Corrupt file. Restore it or retry the download.');
      const dir = await sub(await this.folder(c), 'files');
      const file = dir && (await read(dir, meta.path));
      if (!file || file.size !== meta.size)
        throw Error('File unavailable. Check the backup folder.');
      return file;
    }
    async put(
      c,
      blob,
      { name, kind, preview = false, mime = blob.type, reuse },
      expected = '',
      signal,
    ) {
      const dir = await sub(await this.folder(c, true), 'files', true);
      const check = () => signal?.throwIfAborted();
      const hash = await A.fileHash(blob, check);
      if (expected && !hash.startsWith(expected)) return null;
      const original = A.component(
        name || (kind || 'file') + '-' + hash.slice(0, 8) + '.' + extFor(mime),
        100,
      );
      let file = original;
      if (!/\.[a-zA-Z0-9]{1,10}$/.test(file)) file += '.' + extFor(mime);
      if (
        /\.(?:html?|xhtml|svg|js|mjs|vbs|hta|exe|cmd|bat|ps1|lnk|url|scr|com|reg|msi|wsf|jar)$/i.test(
          file,
        )
      )
        file += '.bin';
      // An album upgrade can give the same bytes a new WhatsApp filename.
      // Keep the verified path and let save() recheck the existing contents.
      let path =
        reuse?.find((f) => f.hash === hash && !f.missing)?.path || hash.slice(0, 16) + '-' + file;
      async function save() {
        for (let i = 0; i < 100; i++) {
          check();
          const old = await read(dir, path);
          if (!old) {
            await write(dir, path, blob);
            const saved = await read(dir, path);
            if (!saved || (await A.fileHash(saved)) !== hash)
              throw Error('Write verification failed · ' + path);
            return;
          }
          if (old.size === blob.size && (await A.fileHash(old, check)) === hash) return;
          // Never replace different bytes, even when a damaged original occupies the path.
          path =
            hash.slice(0, 16) +
            '-recovered-' +
            (i + 1) +
            (file.match(/\.[a-z0-9]{1,10}$/i)?.[0] || '.bin');
        }
        throw Error('Different file at ' + path + '. Move it before retrying.');
      }
      try {
        await save();
      } catch (e) {
        if (!invalidName(e)) throw e;
        const ext = file.match(/\.[a-z0-9]{1,10}$/i)?.[0] || '.' + extFor(mime);
        path = 'file-' + hash.slice(0, 24) + ext;
        await save();
      }
      return {
        name: name || original,
        path,
        hash,
        size: blob.size,
        kind: kind || A.kind(file, mime),
        mime,
        preview,
      };
    }
    async commit(c) {
      A.validate(c, c.dir);
      const folder = await this.folder(c, true);
      const old = await json(folder, 'messages.json');
      if (!old && c.updated)
        throw Error('Transcript missing. Restore messages.json before updating.');
      if (old) {
        A.validate(old, c.dir);
        if (old.key !== c.key || old.updated !== c.updated)
          throw Error('Archive changed in another window. Reload the folder.');
        if (
          this.damaged.has(c.key) ||
          (c.transcriptHash && old.transcriptHash !== c.transcriptHash) ||
          (old.transcriptHash != null && old.transcriptHash !== (await transcriptHash(old)))
        )
          throw Error('Transcript checksum mismatch. Restore messages.json before updating.');
        const keep = new Set(c.messages.map((m) => m.id));
        if (old.messages.some((m) => !keep.has(m.id)))
          throw Error('Update would remove saved messages.');
      }
      const next = { ...c, updated: new Date().toISOString() };
      next.transcriptHash = await transcriptHash(next);
      await write(folder, 'messages.json', next);
      this.incomplete.delete(next.dir);
      this.dirty.delete(next.key);
      this.chats = [next, ...this.chats.filter((t) => t.key !== next.key)];
      await write(folder, 'index.html', A.chatHTML(next));
      return next;
    }
    async finish(report) {
      if (report) {
        await write(this.root, 'last-run.json', report);
        this.last = report;
      }
      await write(
        this.root,
        'contacts.json',
        A.contacts(this.chats).map(({ name, phone, at, conversations }) => ({
          name,
          phone,
          lastActivity: at,
          conversations,
        })),
      );
      await write(this.root, 'index.json', {
        format,
        updated: new Date().toISOString(),
        totals: A.aggregate(this.chats),
        chats: A.libraryRows(this.chats).map(({ c, at }) => ({
          ...A.summary(c),
          lastActivity: at,
        })),
      });
      await write(this.root, 'index.html', A.indexHTML(this.chats));
    }
    async rebuild() {
      for (const c of this.chats) {
        if (this.damaged.has(c.key)) continue;
        await write(await this.folder(c), 'index.html', A.chatHTML(c));
      }
      await this.finish();
    }
    async saveOptions(opts) {
      await write(this.root, 'options.json', opts);
      this.options = opts;
    }
  }
  Object.assign(A, { remember, Store, storeIO: { read, write, sub, json } });
})();
