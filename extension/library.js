(() => {
  'use strict';
  const A = Archive;
  // Keep capture order intact. Message indexes are also the offline anchors and attachment references.
  function dateKey(at) {
    return /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/.test(at) ? at : '';
  }
  function displayDate(at) {
    return dateKey(at) ? at.replace('T', ' ') : '';
  }
  function localTime(instant) {
    const d = new Date(instant);
    if (!Number.isFinite(d.getTime())) return '';
    return new Date(+d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
  function latest(c) {
    let last = '';
    for (const m of c.messages) if (dateKey(m.at) > last) last = m.at;
    return last;
  }
  function sortRows(rows, order = 'new') {
    const collate = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
    return rows.sort((a, b) => {
      if (order === 'az' || order === 'za') {
        const name = collate.compare(a.name, b.name);
        if (name) return order === 'az' ? name : -name;
      }
      if (order === 'most' && a.total !== b.total) return b.total - a.total;
      if (order === 'least' && a.total !== b.total) return a.total - b.total;
      if (!!a.at !== !!b.at) return a.at ? -1 : 1;
      const time = a.at > b.at ? 1 : a.at < b.at ? -1 : 0;
      const tie = a.i - b.i;
      return (time || tie) * (order === 'old' ? 1 : -1);
    });
  }
  function phoneNumber(value) {
    const raw = A.digits(A.clean(value));
    if (!/^\+?[\d ().-]+$/.test(raw)) return '';
    const phone = raw.replace(/[ ().-]/g, '');
    return /^\+?\d{7,15}$/.test(phone) ? phone : '';
  }
  function contacts(chats) {
    const people = new Map(),
      numbers = new Map();
    // A shared display name alone cannot identify which number a group sender uses.
    for (const c of chats) {
      if (c.group) continue;
      const phone = phoneNumber(c.phone) || phoneNumber(c.name);
      if (!phone) continue;
      if (!numbers.has(c.name)) numbers.set(c.name, new Set());
      numbers.get(c.name).add(phone);
    }
    function add(name, chat, at, phone = '') {
      if (!name) return;
      const known = numbers.get(name);
      phone ||= phoneNumber(name) || (known?.size === 1 ? [...known][0] : '');
      const key = JSON.stringify([name, phone]);
      const person = people.get(key) || { name, phone, conversations: new Set(), at: '' };
      person.conversations.add(chat);
      if (dateKey(at) > person.at) person.at = at;
      people.set(key, person);
    }
    for (const c of chats) {
      const phone = c.group ? '' : phoneNumber(c.phone) || phoneNumber(c.name);
      if (!c.group) add(c.name, c.name, latest(c), phone);
      for (const m of c.messages)
        if (!m.mine && m.sender && (!phone || phoneNumber(m.sender) !== phone))
          add(m.sender, c.name, m.at, m.sender === c.name ? phone : '');
    }
    return sortRows(
      [...people.values()].map(({ name, phone, conversations, at }, i) => ({
        type: 'contact',
        name,
        phone,
        at,
        i,
        total: conversations.size,
        conversations: [...conversations],
      })),
    );
  }
  const sender = (c, m) => m.sender || (m.mine ? 'You' : c.group ? '' : c.name);
  function libraryRows(
    chats,
    { tab = 'all', thread = '', query = '', order = 'new', messagesOnly = false } = {},
  ) {
    const q = A.fold(query);
    if (!thread && tab === 'contacts')
      return sortRows(
        contacts(chats).filter(
          (p) =>
            !q ||
            A.fold([p.name, ...p.conversations].join(' ')).includes(q) ||
            (/^\+?[\d ().-]+$/.test(q) && /\d/.test(q) && p.phone.includes(q.replace(/[ ().-]/g, ''))),
        ),
        order,
      );
    const rows = [];
    for (const c of chats) {
      if (thread ? c.key !== thread : tab === 'group' && !c.group) continue;
      const title = !q || A.fold(c.name).includes(q);
      const filtered = !thread && ['files', 'issues'].includes(tab);
      if (!messagesOnly && !thread && !filtered && title) {
        rows.push({ type: 'chat', name: c.name, at: latest(c), total: c.messages.length, c, i: 0 });
      }
      if (!thread && !filtered && !q && !messagesOnly) continue;
      c.messages.forEach((m, i) => {
        if (!thread && tab === 'files' && !m.files?.length) return;
        if (!thread && tab === 'issues' && (!A.status(m) || A.status(m) === 'Web image')) return;
        if (q && !(title && !thread && filtered) && !A.fold(A.searchable(m)).includes(q)) return;
        rows.push({
          type: 'message',
          name: thread ? sender(c, m) : c.name,
          at: dateKey(m.at),
          i,
          c,
          m,
        });
      });
    }
    return sortRows(rows, order);
  }

  // Quoting handles embedded separators and newlines. A text prefix prevents
  // spreadsheet apps from executing formulas copied from untrusted messages.
  function csvCell(value) {
    let s = String(value ?? '');
    if (/^[\s\p{Cf}\p{Cc}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(s)) s = "'" + s;
    return '"' + s.replaceAll('"', '""') + '"';
  }
  function csvFile(rows, kind) {
    const header =
      kind === 'contacts'
        ? ['Name', 'Phone', 'Last activity', 'Conversations', 'Conversation count']
        : [
            'Date and time',
            'Conversation',
            'Type',
            'Sender',
            'Message',
            'Media type',
            'File names',
            'File paths',
            'Status',
            'Previous text',
            'File status',
          ];
    const lines = [header.map(csvCell).join(',')];
    for (const row of rows) {
      const { c, m, at } = row;
      const values =
        kind === 'contacts'
          ? [row.name, row.phone, at, row.conversations.join('\n'), row.total]
          : [
              at,
              c.name,
              c.group ? 'Group' : 'Chat',
              sender(c, m),
              m.body,
              m.kind,
              m.files?.length ? m.files.map((f) => f.name).join('\n') : m.name,
              (m.files || []).map((f) => c.dir + '/files/' + f.path).join('\n'),
              A.status(m),
              (m.previous || []).join('\n'),
              (m.files || []).map(A.fileLabel).join('\n'),
            ];
      lines.push(values.map(csvCell).join(','));
    }
    return new Blob(['\uFEFF', lines.join('\r\n'), '\r\n'], { type: 'text/csv;charset=utf-8' });
  }
  Object.assign(A, {
    dateKey,
    displayDate,
    localTime,
    latest,
    sortRows,
    phoneNumber,
    contacts,
    sender,
    libraryRows,
    csvFile,
  });
})();
