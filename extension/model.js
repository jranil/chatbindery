(() => {
  'use strict';
  const A = Archive;
  const unique = (items) => [...new Set(items)];
  function component(value, max = 68) {
    const s =
      Array.from(
        A.safeName(value)
          .normalize('NFC')
          .replace(/[\p{Cf}\p{Cc}\p{Cs}\p{Co}\p{Zl}\p{Zp}\uFDD0-\uFDEF\uFFFE\uFFFF]/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
        .slice(0, max)
        .join('')
        .replace(/[. ]+$/g, '') || 'File';
    return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s) ? '_' + s : s;
  }
  const safePart = (s) =>
    typeof s === 'string' && !!s && !/[/\\:\0]/.test(s) && !['.', '..'].includes(s);
  const dateKey = (d) =>
    [
      d.getFullYear(),
      String(d.getMonth() + 1).padStart(2, '0'),
      String(d.getDate()).padStart(2, '0'),
    ].join('-');
  function relative(label) {
    const day = new Date();
    const key = label.toLowerCase();
    if (/^(yesterday|دیروز|أمس)$/.test(key)) day.setDate(day.getDate() - 1);
    else if (!/^(today|امروز|اليوم)$/.test(key)) {
      const n = [
        'sunday',
        'monday',
        'tuesday',
        'wednesday',
        'thursday',
        'friday',
        'saturday',
      ].indexOf(key);
      if (n === -1) return label;
      day.setDate(day.getDate() - ((day.getDay() - n + 7) % 7 || 7));
    }
    return dateKey(day);
  }
  function normalize(rows, order) {
    const raw = rows.map(
      (m) =>
        A.splitHeader(m.stamp || '') ||
        (m.day && m.time && A.splitHeader('[' + m.time + ', ' + relative(m.day) + '] ')),
    );
    let chosen = order;
    if (!chosen || chosen === 'auto') {
      try {
        const detected = A.dateOrder(raw.filter(Boolean));
        chosen = detected.ambiguous ? 'mdy' : detected.order;
      } catch {
        chosen = 'mdy';
      }
    }
    return rows.map((m, i) => {
      let at = '';
      if (raw[i]) {
        try {
          at = A.timestamp(raw[i], chosen);
        } catch {
          try {
            at = A.timestamp(raw[i], chosen === 'mdy' ? 'dmy' : 'mdy');
          } catch {}
        }
      }
      const { available, downloadable, group, preview, ...row } = m;
      return { ...row, at: at || [m.day, m.time].filter(Boolean).join(' ') };
    });
  }
  // A thumbnail is not necessarily the first picture in an album. Older archives
  // have no position for it. Match by content, never by its place in files[].
  function albumSlots(m) {
    const slots = Array(m.albumSize).fill(null);
    for (const f of m.files || []) {
      if (Number.isInteger(f.albumIndex) && f.albumIndex >= 0 && f.albumIndex < slots.length)
        slots[f.albumIndex] = f;
    }
    return slots;
  }
  function mergeAlbum(before, m) {
    const size = Math.max(before.albumSize || 0, m.albumSize || 0);
    const slots = albumSlots({ ...before, albumSize: size });
    const extras = new Map();
    for (const f of [...(before.files || []), ...(m.files || [])]) {
      const i = f.albumIndex;
      if (i == null) extras.set(f.path, f);
      else if (!slots[i] || (!f.missing && (!f.preview || slots[i].preview))) slots[i] = f;
    }
    const indexed = slots.filter(Boolean);
    const complete = slots.every((f) => f && !f.preview && !f.missing);
    const remaining = [...extras.values()].filter(
      (f) =>
        !(f.preview && complete) &&
        !indexed.some((item) => item.path === f.path || (f.hash && item.hash === f.hash)),
    );
    return [...indexed, ...remaining];
  }
  function upgrade(before, m) {
    const keepBody =
      before.body &&
      (!m.body ||
        (m.cut && !before.cut) ||
        /^(this message was deleted|you deleted this message|waiting for this message)/i.test(
          m.body,
        ));
    const out = {
      ...before,
      ...m,
      body: keepBody ? before.body : m.body,
      at: m.at || before.at,
      sender: m.sender || before.sender,
    };
    if (before.name && !m.name) out.name = before.name;
    if (keepBody) out.cut = before.cut;
    if (before.body && out.body && before.body !== out.body)
      out.previous = unique([...(before.previous || []), before.body]);
    if (before.albumSize || m.albumSize) {
      out.kind = 'album';
      out.albumSize = Math.max(before.albumSize || 0, m.albumSize || 0);
      out.files = mergeAlbum(before, m);
      delete out.name;
      if (albumSlots(out).every((f) => f && !f.missing)) delete out.fileIssue;
    } else if (before.files?.length || m.files?.length) {
      const files = new Map([...(before.files || []), ...(m.files || [])].map((f) => [f.path, f]));
      out.files = [...files.values()];
      if (out.files.some((f) => !f.missing)) delete out.fileIssue;
      // A recovered copy can have a different safe name. Keep unrelated manual files.
      if (m.files?.some((f) => !f.missing && !f.preview))
        out.files = out.files.filter(
          (f) =>
            !f.missing ||
            (before.files?.length > 1 &&
              !f.preview &&
              !m.files.some((n) => n.hash && n.hash.startsWith(expectedHash(f) || '-'))),
        );
    }
    if (out.files?.length || out.body || out.kind) out.unknown = false;
    return out;
  }
  // DOM order works even when timestamps are absent or several messages share one minute.
  function merge(old, incoming) {
    const original = new Map(old.map((m) => [m.id, m])),
      before = new Map(),
      seen = new Set();
    let pending = [];
    for (const m of incoming) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      if (!original.has(m.id)) pending.push(m);
      else {
        if (pending.length) before.set(m.id, pending);
        pending = [];
        original.set(m.id, upgrade(original.get(m.id), m));
      }
    }
    return (
      before.size
        ? old.flatMap((m) => (before.get(m.id) || []).concat(original.get(m.id)))
        : [...original.values()]
    ).concat(pending);
  }
  function newChat(name, group = false, source = 'web') {
    const key = crypto.randomUUID();
    const dir = (group ? 'Groups/' : 'Chats/') + component(name, 53) + ' - ' + key.slice(0, 10);
    return {
      format: 'dayfile.chat.3',
      key,
      name,
      dir,
      group,
      source,
      messages: [],
      updated: '',
      coverage: '',
      lastWeb: '',
    };
  }
  function validate(c, dir) {
    const validFile = (f) =>
      f &&
      safePart(f.path) &&
      typeof f.name === 'string' &&
      Number.isSafeInteger(f.size) &&
      f.size >= 0;
    if (
      c?.format !== 'dayfile.chat.3' ||
      c.dir !== dir ||
      !/^(Chats|Groups)\/[^/]+$/.test(dir) ||
      !safePart(dir.split('/')[1]) ||
      typeof c.name !== 'string' ||
      !/^[a-f0-9-]{36}$/.test(c.key) ||
      !Array.isArray(c.messages) ||
      c.messages.some(
        (m) =>
          !m?.id ||
          typeof m.id !== 'string' ||
          typeof m.body !== 'string' ||
          (m.albumSize != null &&
            (!Number.isInteger(m.albumSize) || m.albumSize < 1 || m.albumSize > 1000)) ||
          (m.files &&
            (!Array.isArray(m.files) ||
              !m.files.every(validFile) ||
              m.files.some(
                (f) =>
                  f.albumIndex != null &&
                  (!m.albumSize ||
                    !Number.isInteger(f.albumIndex) ||
                    f.albumIndex < 0 ||
                    f.albumIndex >= m.albumSize),
              ))),
      ) ||
      new Set(c.messages.map((m) => m.id)).size !== c.messages.length
    )
      throw Error('Cannot read ' + dir + '/messages.json. Check the file before updating.');
    return c;
  }
  // Pre-0.3.5 filenames contain a prefix of the same block digest.
  function expectedHash(f) {
    if (f.hash != null) return /^[a-f0-9]{64}$/.test(f.hash) ? f.hash : 'invalid';
    return (
      f.path?.match(/^([a-f0-9]{16})-/)?.[1] || f.path?.match(/^file-([a-f0-9]{24})\./)?.[1] || ''
    );
  }
  function fileLabel(f) {
    const type = f.preview ? 'Preview' : 'Original';
    if (f.damage) return type + ' · Corrupt';
    if (f.missing) return type + ' · Missing';
    return f.unverified ? type + ' · Unverified' : type;
  }
  function status(m) {
    if (m.files?.some((f) => f.damage === 'size')) return 'File size changed';
    if (m.files?.some((f) => f.damage)) return 'File checksum mismatch';
    if (m.files?.some((f) => f.missing)) return 'File missing';
    if (m.files?.some((f) => f.unverified)) return 'No saved checksum';
    if (m.unknown && !m.kind && !m.body && !m.files?.length) return 'Unsupported message';
    if (m.cut) return 'Shortened text';
    if (m.albumSize) {
      const slots = albumSlots(m);
      const count = slots.filter(Boolean).length;
      if (count < slots.length)
        return (
          count +
          ' of ' +
          slots.length +
          ' album files saved' +
          (m.fileIssue === 'disabled' ? ' · Downloads turned off' : '')
        );
      if (slots.some((f) => f.preview)) return 'Album contains previews';
    }
    if (m.kind && !m.files?.length) {
      if (m.kind === 'view once') return 'View once · skipped';
      if (m.fileIssue === 'control' || m.fileIssue === 'menu') return 'Download option missing';
      if (m.fileIssue === 'timeout' || m.fileIssue === 'retry-timeout') return 'Download timed out';
      if (m.fileIssue === 'row') return 'Message no longer visible';
      if (m.fileIssue === 'read') return 'Could not read file';
      if (m.fileIssue === 'disabled') return 'Downloads turned off';
      return 'File unavailable';
    }
    if (m.files?.length && m.files.every((f) => f.preview)) return 'Web image';
    return '';
  }
  const searchable = (m) =>
    [
      m.sender,
      m.at,
      m.body,
      m.kind,
      m.name,
      ...(m.previous || []),
      ...(m.files || []).map((f) => f.name),
    ]
      .filter(Boolean)
      .join(' ');
  function summary(c) {
    const files = c.messages.flatMap((m) => m.files || []);
    const available = new Map(files.filter((f) => !f.missing).map((f) => [f.path, f]));
    const warnings = c.messages.filter((m) => status(m) && status(m) !== 'Web image').length;
    return {
      key: c.key,
      name: c.name,
      group: c.group,
      dir: c.dir,
      updated: c.updated,
      coverage: c.coverage,
      messages: c.messages.length,
      files: available.size,
      bytes: [...available.values()].reduce((a, f) => a + f.size, 0),
      warnings,
      webImages: files.filter((f) => f.preview && !f.missing).length,
    };
  }
  const aggregate = (chats) =>
    chats.map(summary).reduce(
      (a, s) => {
        for (const k of ['messages', 'files', 'bytes', 'warnings', 'webImages']) a[k] += s[k];
        if (s.group) a.groups++;
        a.chats++;
        return a;
      },
      { chats: 0, groups: 0, messages: 0, files: 0, bytes: 0, warnings: 0, webImages: 0 },
    );
  function findChat(chats, t, head) {
    const ids = new Set(head.map((m) => m.id));
    const web = chats.filter((c) => c.source === 'web');
    const named = web.filter((c) => c.name === t.name);
    const matches = named.filter((c) => c.messages.some((m) => ids.has(m.id)));
    if (matches.length === 1) return matches[0];
    if (t.duplicate || named.length > 1) return null;
    return named[0] || null;
  }
  Object.assign(A, {
    component,
    safePart,
    normalize,
    albumSlots,
    merge,
    newChat,
    validate,
    expectedHash,
    fileLabel,
    status,
    summary,
    aggregate,
    searchable,
    findChat,
  });
})();
