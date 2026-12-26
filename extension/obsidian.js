(() => {
  'use strict';
  const A = Archive;
  const { read, write, sub, json } = A.storeIO;
  const version = 'chatbindery.obsidian.1';
  const marker = '.chatbindery.json';

  // Only generated links should resolve. Keep pasted Markdown, HTML and embeds literal.
  const inline = (s) =>
    String(s ?? '')
      .replace(/[\r\n\t]+/g, ' ')
      .trim()
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/[\\`*_[\]{}#|!^~$%=]/g, '\\$&');
  const block = (s) =>
    String(s)
      .split(/\r\n?|\n/)
      .map((line) => inline(line).replace(/^([-+]|\d+[.)])(?=\s)/, '\\$1'))
      .join('  \n');
  const slug = (name, max) =>
    A.component(
      String(name)
        .replace(/[\\/#%^[\]|]/g, ' ')
        .replace(/^\.+/, ''),
      max,
    );
  const pathURL = (name) =>
    name
      .split('/')
      .map((part) => encodeURIComponent(part).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29')))
      .join('/');
  const link = (name, path) => '[' + inline(name) + '](' + pathURL(path) + ')';
  const notePath = (c) =>
    (c.group ? 'Groups/' : 'Chats/') + slug(c.name, 54) + ' - ' + c.key.slice(0, 12) + '.md';
  const embed = /\.(?:png|jpg|jpeg|webp|avif|bmp|gif|flac|m4a|mp3|ogg|wav|webm|3gp|mkv|mov|mp4|ogv)$/i;
  function attachmentName(file, hash) {
    const ext = file.path.match(/\.([a-z0-9]{1,12})$/i)?.[1]?.toLowerCase() || 'bin';
    // Incoming notes, code and vault configuration must remain inert.
    const suffix =
      /^(md|markdown|mdx|canvas|base|js|mjs|css|svg|html?|xml|json|lnk|url|exe|bat|cmd|ps1|vbs|scr|msi)$/i.test(
        ext,
      )
        ? ext + '.bin'
        : /^(opus|oga)$/.test(ext)
          ? 'ogg'
          : ext;
    return (
      hash.slice(0, 20) + '-' + slug(file.name.replace(/\.[a-z0-9]{1,12}$/i, ''), 54) + '.' + suffix
    );
  }
  const checksum = (s) => A.fileHash(new Blob([s]));
  async function openFolder(root) {
    const dir = await sub(root, 'Obsidian', true);
    const meta = await json(dir, marker);
    if (!meta) {
      for await (const _ of dir.values())
        throw Error('Obsidian folder already in use. Rename it and export again.');
      await write(dir, marker, { format: version });
    } else if (meta.format !== version)
      throw Error('Different Obsidian folder. Rename it and export again.');
    return dir;
  }

  // Each note carries a checksum so partial exports are resumable and personal
  // edits survive. No vault settings or files outside our generated paths change.
  async function note(root, path, lines, result, signal) {
    const [folder, name] = path.includes('/') ? path.split('/') : ['', path];
    const dir = folder ? await sub(root, folder, true) : root;
    const body = lines.join('\n').trimEnd() + '\n';
    const saved = await read(dir, name);
    const output = body + '\n<!-- ChatBindery ' + (await checksum(body)) + ' -->\n';
    if (saved) {
      const previous = (await saved.text()).replace(/\r\n/g, '\n');
      if (previous === output) return;
      const match = previous.match(/\n<!-- ChatBindery ([a-f0-9]{64}) -->\n?$/);
      if (!match || (await checksum(previous.slice(0, match.index))) !== match[1]) {
        result.protected.push(path);
        return;
      }
    }
    signal?.throwIfAborted();
    await write(dir, name, output);
    result.written++;
  }
  async function exportObsidian(store, progress = () => {}, signal) {
    signal?.throwIfAborted();
    if (store.damaged.size) throw Error('Transcript checksum mismatch. Check files before exporting.');
    const chats = A.libraryRows(store.chats).map((row) => row.c);
    if (!chats.length) throw Error('No chats to export.');
    const root = await openFolder(store.root);
    const result = { chats: chats.length, written: 0, files: 0, copied: 0, missing: 0, protected: [] };
    const index = ['# ChatBindery', '', '[Contacts](Contacts.md)', ''];
    const people = ['# Contacts', '', '[ChatBindery](ChatBindery.md)', ''];
    const byName = new Map(),
      files = new Map(),
      paths = new Set();
    let media;
    async function copy(c, f) {
      const blob = await store.binary(c, f);
      const check = () => signal?.throwIfAborted();
      const hash = await A.fileHash(blob, check);
      if (!hash.startsWith(A.expectedHash(f)))
        throw Error('File checksum mismatch. Run Check files before exporting.');
      if (files.has(hash)) return files.get(hash);
      media ||= await sub(root, 'Attachments', true);
      const name = attachmentName(f, hash);
      const existing = await read(media, name);
      if (
        existing?.size &&
        (existing.size !== blob.size || (await A.fileHash(existing, check)) !== hash)
      )
        throw Error('Changed attachment. Move it and retry: Attachments/' + name);
      if (!existing?.size) {
        check();
        await write(media, name, blob);
        result.copied++;
      }
      result.files++;
      files.set(hash, name);
      return name;
    }
    let n = 0;
    for (const group of [false, true]) {
      const subset = chats.filter((c) => !!c.group === group);
      if (!subset.length) continue;
      index.push(group ? '## Groups' : '## Chats', '');
      for (const c of subset) {
        signal?.throwIfAborted();
        progress(++n + ' / ' + chats.length + ' · ' + c.name);
        const path = notePath(c);
        if (paths.has(path.toLowerCase())) throw Error('Duplicate note path. Check ' + c.name);
        paths.add(path.toLowerCase());
        if (!byName.has(c.name)) byName.set(c.name, []);
        byName.get(c.name).push(c);
        const date = A.latest(c).slice(0, 10);
        index.push('- ' + link(c.name, path) + (date ? ' · ' + date : '') + ' · ' + c.messages.length);
        const lines = [
          '# ' + inline(c.name),
          '',
          '[ChatBindery](../ChatBindery.md)' + (c.phone ? ' · ' + inline(c.phone) : ''),
          '',
        ];
        let day;
        for (const { m, at, name } of A.libraryRows([c], { thread: c.key })) {
          signal?.throwIfAborted();
          const next = at.slice(0, 10) || 'Undated';
          if (day !== next) {
            day = next;
            lines.push('## ' + day, '');
          }
          const time = at.slice(11);
          lines.push('**' + (time ? time + ' · ' : '') + inline(name || 'Unknown sender') + '**  ');
          if (m.body) lines.push(block(m.body));
          for (const old of m.previous || []) lines.push('', '_Previous text_  ', block(old));
          for (const f of m.files || []) {
            if (f.missing) {
              result.missing++;
              lines.push('', (f.damage ? '_Corrupt file_' : '_Missing file_') + ' · ' + inline(f.name));
              continue;
            }
            const file = await copy(c, f);
            const url = '../Attachments/' + file;
            lines.push('', link(f.name, url) + ' · ' + A.fileLabel(f));
            if (embed.test(file)) lines.push('', '![](' + pathURL(url) + ')');
          }
          const issue = A.status(m);
          if (issue && !['File missing', 'Web image'].includes(issue)) {
            if (m.albumSize) result.missing += A.albumSlots(m).filter((f) => !f).length;
            else if (m.kind && !m.files?.length && m.kind !== 'view once') result.missing++;
            lines.push('', [m.kind, m.name, issue].filter(Boolean).map(inline).join(' · '));
          }
          lines.push('');
        }
        await note(root, path, lines, result, signal);
      }
      index.push('');
    }
    for (const p of A.contacts(chats)) {
      const refs = p.conversations
        .flatMap((name) => byName.get(name) || [])
        .filter((c) => c.group || !p.phone || !c.phone || c.phone === p.phone)
        .map((c) => link(c.name, notePath(c)));
      people.push('- ' + [inline(p.name), inline(p.phone), ...refs].filter(Boolean).join(' · '));
    }
    await note(root, 'Contacts.md', people, result, signal);
    await note(root, 'ChatBindery.md', index, result, signal);
    return result;
  }
  A.exportObsidian = exportObsidian;
})();
