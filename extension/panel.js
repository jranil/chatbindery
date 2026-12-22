(() => {
  'use strict';
  const A = Archive,
    $ = (s) => document.querySelector(s),
    e = A.esc,
    num = (n) => n.toLocaleString('en-US');
  const count = (n, label) => num(n) + ' ' + label + (n === 1 ? '' : 's');
  let store,
    handle,
    busy = false,
    job,
    controller,
    lastError,
    previousQuery = '',
    thread = '',
    tab = 'all',
    limit = 60,
    objectUrl = '',
    timer;
  const dialog = $('#dialog');
  const set = (id, s) => {
    $(id).hidden = !s;
    $(id).textContent = s || '';
  };
  const progress = (message) => set('#step', message);
  const canSkip = (value) => ($('#skip').hidden = !value);
  const warn = (message) => set(dialog.open ? '#problem' : '#alert', message);
  const paths = {
    chat: 'M4 18V5h16v12H9l-5 4zM8 10h8M8 13h4',
    group:
      'M3 20v-2c0-5 12-5 12 0v2M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M16 5a3 3 0 0 1 0 6m1 3q5 0 5 6',
    file: 'M6 3h8l5 5v13H6zM14 3v6h5M9 13h6M9 16h4',
  };
  const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
  function modal(title, html) {
    $('#heading').textContent = title;
    $('#form').innerHTML = html;
    set('#problem', '');
    if (!dialog.open) dialog.showModal();
  }
  $('#close').onclick = () => dialog.close();
  dialog.addEventListener('close', () => {
    $('#form').replaceChildren();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
  });
  const catchError = (err) => {
    if (err.name !== 'AbortError') {
      lastError = err;
      warn(err.message || String(err));
    }
  };
  async function locked(fn) {
    if (busy) return;
    busy = true;
    lastError = null;
    set('#alert', '');
    progress('Opening folder…');
    $('#actions').hidden = true;
    $('#report').hidden = true;
    $('#progress').hidden = false;
    document.querySelectorAll('[data-lock]').forEach((b) => (b.disabled = true));
    try {
      await navigator.locks.request('dayfile3-writer', { ifAvailable: true }, async (lock) => {
        if (!lock) throw Error('A backup is running in another window.');
        await fn();
      });
    } catch (err) {
      catchError(err);
    } finally {
      busy = false;
      job = controller = null;
      canSkip(false);
      document.querySelectorAll('[data-lock]').forEach((b) => (b.disabled = false));
      $('#stop').hidden = $('#progress').hidden = true;
      $('#actions').hidden = false;
      paint();
    }
  }
  async function access(h) {
    const opts = { mode: 'readwrite' };
    if (
      (await h.queryPermission(opts)) !== 'granted' &&
      (await h.requestPermission(opts)) !== 'granted'
    )
      throw Error('Allow access to the backup folder.');
  }
  async function attach(h) {
    await access(h);
    const next = await A.Store.connect(h);
    store = next;
    handle = h;
    try {
      await A.remember(h);
    } catch {
      warn('Folder connected for this session. Choose it again after closing.');
    }
    tab = 'all';
    thread = '';
    $('#query').value = '';
    if (store.notes.length) warn(store.notes.join(' · '));
  }
  const choose = () =>
    locked(async () => {
      const folder = await window.showDirectoryPicker({ id: 'dayfile3', mode: 'readwrite' });
      await attach(folder);
    });
  $('#choose').onclick = () => (handle ? locked(() => attach(handle)) : choose());
  $('#other').onclick = $('#swap').onclick = choose;
  $('#refresh').onclick = () => locked(() => attach(handle));
  $('#expand').onclick = () =>
    chrome.tabs.create({ url: chrome.runtime.getURL('panel.html#reader') });
  if (location.hash === '#reader') {
    $('#expand').hidden = true;
    document.body.classList.add('wide');
  }
  async function write(fn) {
    return locked(async () => {
      await access(handle);
      await store.load();
      await fn();
    });
  }
  function when(at) {
    const label = A.displayDate(at);
    return label
      ? `<time datetime="${e(at)}" dir="ltr">${e(label)}</time>`
      : '<time title="Date unavailable">—</time>';
  }
  function report() {
    const r = store.last;
    $('#report').hidden = !r;
    if (!r) return;
    const announcements = r.announcements || [],
      manual = r.manual || [];
    const unlisted = r.unlisted || [];
    const skipped = announcements.length + manual.length + r.skipped;
    const phone = r.results.filter((s) => s.coverage === 'Older history on phone');
    const issue = r.errors.length || r.stopped || r.unresolved;
    $('#report').className = issue ? 'attention' : '';
    $('#last').textContent = [
      r.stopped && 'Stopped',
      r.retry && r.recovered + ' recovered',
      r.retry && r.unresolved && r.unresolved + ' unresolved',
      !r.retry && (r.saved || !r.unchanged) && r.saved + ' saved',
      r.unchanged && r.unchanged + ' unchanged',
      !r.retry && (r.added || !r.unchanged) && count(r.added, 'new message'),
      !r.retry && r.downloaded && count(r.downloaded, 'file'),
      r.failed && r.failed + ' failed',
      skipped && skipped + ' skipped',
      unlisted.length && count(unlisted.length, 'chat') + ' unavailable',
      issue && !r.failed && !r.stopped && 'Review',
      phone.length && phone.length + ' partial',
    ]
      .filter(Boolean)
      .join(' · ');
    const groups = new Map();
    function add(reason, name) {
      if (!groups.has(reason)) groups.set(reason, []);
      if (name) groups.get(reason).push(name);
    }
    for (const error of r.errors) {
      const i = error.lastIndexOf(' · ');
      if (i < 0) add(error);
      else add(error.slice(i + 3), error.slice(0, i));
    }
    for (const name of announcements) add('Announcements skipped', name);
    for (const name of manual) add('Manually skipped', name);
    for (const name of unlisted) add('Absent from the WhatsApp chat list', name);
    for (const key of Object.keys(A.reasons))
      if (key !== 'unlisted' && r.causes?.[key]) add(r.causes[key] + ' · ' + A.reasons[key]);
    for (const c of phone) add('Older history on phone', c.name);
    for (const c of r.results)
      if (c.warnings) add('Missing or incomplete messages', c.name + ' (' + c.warnings + ')');
    const lines = [
      A.displayDate(A.localTime(r.ended)),
      r.listed + ' listed',
      r.skipped && r.skipped + ' excluded',
    ];
    $('#details').innerHTML =
      '<div>' +
      e(lines.filter(Boolean).join(' · ')) +
      '</div>' +
      [...groups]
        .map(([reason, names]) =>
          names.length
            ? `<details><summary>${e(reason)} (${names.length})</summary>${names
                .sort((a, b) => a.localeCompare(b))
                .map((n) => '<div dir="auto">' + e(n) + '</div>')
                .join('')}</details>`
            : '<div>' + e(reason) + '</div>',
        )
        .join('');
  }
  function paint() {
    $('#connect').hidden = !!store;
    $('#ready').hidden = $('#library').hidden = $('#import').hidden = $('#export').hidden = !store;
    if (!store) {
      $('#folderLog').hidden = !lastError;
      $('#choose').textContent = handle ? 'Reconnect folder' : 'Choose folder';
      $('#other').hidden = !handle;
      if (handle) $('#intro').textContent = handle.name + ' · Allow access to reopen your archive.';
      return;
    }
    $('#path').textContent = [handle.name !== store.root.name && handle.name, store.root.name]
      .filter(Boolean)
      .join(' / ');
    const selected = !!store.options.exclude.length;
    $('#resume').hidden = !store.resume;
    $('#resume').textContent = store.resume?.mode === 'retry' ? 'Resume retry' : 'Resume backup';
    $('#backup').className = store.resume ? 'link secondary' : 'primary';
    $('#backup').textContent = store.chats.some((c) => c.source === 'web')
      ? selected
        ? 'Update selected'
        : 'Update backup'
      : selected
        ? 'Back up selected'
        : 'Back up all';
    if (store.resume) $('#backup').textContent = 'Start new';
    const s = A.aggregate(store.chats);
    $('#counts').innerHTML =
      ['chat', 'message', 'file']
        .map(
          (label) =>
            '<span><b>' +
            num(s[label + 's']) +
            '</b> ' +
            label +
            (s[label + 's'] === 1 ? '' : 's') +
            '</span>',
        )
        .join('') +
      '<span>' +
      A.bytes(s.bytes) +
      '</span>';
    $('[data-tab=issues]').textContent = 'Gaps' + (s.warnings ? ' ' + num(s.warnings) : '');
    $('#export').disabled = busy || !s.chats;
    report();
    render();
  }
  const filters = () => ({ tab, thread, query: $('#query').value, order: $('#sort').value });
  function download(blob, name) {
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = name;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  function health() {
    const log = A.diagnostics(store, lastError);
    const { counts, issues, lastVerification: v } = log;
    const rows = [
      ['Original files', counts.originals],
      ['Preview files', counts.previews],
      ['Missing from disk', counts.missing],
      ['Corrupt', counts.corrupt],
      ['Not downloaded', counts.unsaved],
    ];
    if (counts.unverified) rows.push(['Without checksum', counts.unverified]);
    if (counts.viewOnce) rows.push(['View once · skipped', counts.viewOnce]);
    const reasons = (label, codes) =>
      Object.keys(codes).length
        ? '<details><summary>' +
          label +
          '</summary>' +
          Object.entries(codes)
            .map(([key, n]) => '<small>' + num(n) + ' · ' + e(A.reasons[key]) + '</small>')
            .join('') +
          '</details>'
        : '';
    const checked = v
      ? 'Last check · ' +
        A.displayDate(A.localTime(store.verification.ended)) +
        ' · ' +
        num(v.verified) +
        ' of ' +
        num(v.checked) +
        ' files verified'
      : 'Verify saved files offline. Previews may be smaller than the originals.';
    modal(
      'Check files',
      '<dl class="health-grid">' +
        rows.map(([label, n]) => '<dt>' + label + '</dt><dd>' + num(n) + '</dd>').join('') +
        '</dl><small id="verified">' +
        e(checked) +
        (v
          ? '<br>' +
            count(v.transcripts, 'transcript') +
            ' verified' +
            (v.legacyTranscripts ? ' · ' + v.legacyTranscripts + ' checksums added' : '')
          : '') +
        '</small>' +
        (store.damaged.size
          ? '<p class="warn">Restore messages.json for these chats before updating.</p>' +
            store.chats
              .filter((c) => store.damaged.has(c.key))
              .map((c) => '<small dir="auto">' + e(c.dir) + '</small>')
              .join('')
          : '') +
        '<button class="primary" id="verify">Verify files</button>' +
        reasons('Archive issues', issues) +
        reasons('Last run', log.lastRun.causes) +
        (counts.previewOnly
          ? '<label class="check"><input id="previews" type="checkbox">Try originals for messages with previews</label>'
          : '') +
        '<button class="bordered" id="retry">Retry missing files</button>' +
        '<small id="retryHint"></small>' +
        '<button class="link" id="diagnostics">Download diagnostics</button>' +
        '<small>No names, messages, file paths or IDs.</small>',
    );
    const refresh = () => {
      const n = counts.retry + ($('#previews')?.checked ? counts.previewOnly : 0);
      const reader = location.hash === '#reader';
      $('#retry').disabled = reader || !n || !store.options.files;
      $('#retryHint').textContent = reader
        ? 'Use the side panel on WhatsApp Web to retry files.'
        : !store.options.files
          ? 'Turn on downloads in Backup options.'
          : n
            ? count(n, 'message') + ' in the archive. Skips excluded chats and chats absent from Web.'
            : 'No missing files to retry on WhatsApp Web.';
    };
    refresh();
    if ($('#previews')) $('#previews').onchange = refresh;
    $('#verify').onclick = verify;
    $('#retry').onclick = () =>
      start(false, null, { retry: true, previews: !!$('#previews')?.checked });
    $('#diagnostics').onclick = () => downloadLog(log);
  }
  function downloadLog(log) {
    download(
      new Blob([JSON.stringify(log, null, 2) + '\n'], { type: 'application/json' }),
      'ChatBindery-diagnostics.json',
    );
  }
  $('#folderLog').onclick = () => downloadLog(A.diagnostics(null, lastError));
  $('#health').onclick = health;
  async function verify() {
    dialog.close();
    await locked(async () => {
      controller = new AbortController();
      const { signal } = controller;
      $('#stop').hidden = $('#stop').disabled = false;
      await access(handle);
      await store.load(signal);
      await store.verify(progress, signal);
      health();
    });
  }
  async function saveObsidian() {
    dialog.close();
    await locked(async () => {
      controller = new AbortController();
      const { signal } = controller;
      $('#stop').hidden = $('#stop').disabled = false;
      await access(handle);
      await store.load(signal);
      const result = await A.exportObsidian(store, progress, signal);
      const summary = [
        count(result.chats, 'chat'),
        count(result.files, 'file'),
        result.missing && result.missing + ' unavailable',
      ]
        .filter(Boolean)
        .join(' · ');
      modal(
        'Obsidian folder',
        `<p>${e(store.root.name)}/Obsidian</p>
        <small>${e(summary)}</small><p>Open the folder as a vault or copy it into your vault. Start with <b>ChatBindery.md</b>.</p>
        ${result.protected.length ? '<p>Edited notes kept. Rename them to export fresh copies.</p><small>' + result.protected.map(e).join('<br>') + '</small>' : ''}`,
      );
    });
  }
  function exportDialog() {
    const state = filters();
    const scoped = !!thread || !!state.query || !['all', 'contacts'].includes(tab);
    const contactView = !thread && tab === 'contacts';
    modal(
      'Export',
      `<label>Format<select id="format"><option value="csv">CSV</option><option value="obsidian">Obsidian folder</option></select></label>
      <label id="scopeLabel">Include<select id="scope">
      ${scoped ? '<option value="view">' + (thread && !state.query ? 'This chat' : contactView ? 'Matching contacts' : 'Matching messages') + '</option>' : ''}
      <option value="messages">All messages</option><option value="contacts" ${contactView && !scoped ? 'selected' : ''}>All contacts</option><option value="phones">Contacts with phone numbers</option>
    </select></label><small id="estimate"></small><button id="download" class="primary">Download CSV</button>`,
    );
    let rows, kind;
    const refresh = () => {
      const obsidian = $('#format').value === 'obsidian';
      $('#scopeLabel').hidden = obsidian;
      $('#download').textContent = obsidian ? 'Export Obsidian folder' : 'Download CSV';
      if (obsidian) {
        const s = A.aggregate(store.chats);
        $('#estimate').textContent =
          count(s.chats, 'chat') +
          ' · ' +
          count(s.files, 'file') +
          ' · ' +
          A.bytes(s.bytes) +
          '. Copies all chats and files to ' +
          store.root.name +
          '/Obsidian. Keeps edited notes.';
        $('#download').disabled = !s.chats;
        return;
      }
      const scope = $('#scope').value;
      kind =
        scope === 'phones'
          ? 'contacts'
          : scope === 'view'
            ? contactView
              ? 'contacts'
              : 'messages'
            : scope;
      const opts =
        scope === 'view'
          ? state
          : { tab: kind === 'contacts' ? 'contacts' : 'all', order: state.order };
      rows = A.libraryRows(store.chats, {
        ...opts,
        order: ['most', 'least'].includes(opts.order) ? 'new' : opts.order,
        messagesOnly: true,
      });
      if (scope === 'phones') rows = rows.filter((row) => row.phone);
      $('#estimate').textContent =
        count(rows.length, kind === 'contacts' ? 'contact' : 'message') +
        ' · UTF-8 · ' +
        (kind === 'contacts'
          ? num(rows.filter((row) => row.phone).length) + ' with phone numbers'
          : 'File paths included');
      $('#download').disabled = !rows.length;
    };
    $('#format').onchange = $('#scope').onchange = refresh;
    refresh();
    $('#download').onclick = () => {
      if ($('#format').value === 'obsidian') return saveObsidian();
      download(
        A.csvFile(rows, kind),
        'ChatBindery-' + kind + '-' + A.localTime(Date.now()).slice(0, 10) + '.csv',
      );
      dialog.close();
    };
  }
  $('#export').onclick = exportDialog;
  $('#sort').onchange = reset;
  $('#columns').onclick = (ev) => {
    const b = ev.target.closest('[data-sort]');
    if (!b) return;
    const [first, second] = b.dataset.sort.split(',');
    $('#sort').value = $('#sort').value === first && second ? second : first;
    reset();
  };
  function render() {
    if (!store) return;
    const c = store.chats.find((item) => item.key === thread);
    if (!c) thread = '';
    for (const b of document.querySelectorAll('[data-tab]'))
      b.setAttribute('aria-pressed', String(!c && b.dataset.tab === tab));
    $('#trail').innerHTML = c
      ? `<button class="link" data-back>← Back</button><div class="title"><b dir="auto">${e(c.name)}</b><button class="link" data-add data-lock ${busy ? 'disabled' : ''}>Add files</button></div><small>${e(c.coverage)}</small>`
      : '';
    const contacts = !c && tab === 'contacts';
    const overview =
      !c && (contacts || (['all', 'group'].includes(tab) && !A.fold($('#query').value)));
    const most = $('#sort option[value=most]');
    const least = $('#sort option[value=least]');
    least.hidden = !overview;
    least.textContent = contacts ? 'Fewest chats' : 'Fewest messages';
    most.hidden = !overview;
    most.textContent = contacts ? 'Most chats' : 'Most messages';
    if (!overview && ['most', 'least'].includes($('#sort').value)) $('#sort').value = 'new';
    const rows = A.libraryRows(store.chats, filters());
    const order = $('#sort').value;
    $('#matches').textContent =
      tab === 'all' && overview
        ? ''
        : count(rows.length, contacts ? 'contact' : overview ? 'chat' : c ? 'message' : 'result');
    $('#query').placeholder = contacts
      ? 'Search names, numbers and chats'
      : c
        ? 'Search this chat'
        : 'Search chats, messages and files';
    $('#columns').hidden = !overview;
    const column = (text, mode) =>
      `<button data-sort="${mode}">${text}${mode.split(',').includes(order) ? (['old', 'az', 'least'].includes(order) ? ' ↑' : ' ↓') : ''}</button>`;
    $('#columns').innerHTML = overview
      ? column(contacts ? 'Name' : 'Conversation', 'az,za') +
        column(contacts ? 'Chats' : 'Messages', 'most,least') +
        column(contacts ? 'Last activity' : 'Last message', 'new,old')
      : '';
    const html = rows.slice(0, limit).map((row) => {
      const { c: item, i, m, at } = row;
      if (row.type === 'contact') {
        const chats = row.conversations.filter((name) => name !== row.name).join(' · ');
        const phone =
          row.phone && !A.phoneNumber(row.name) ? `<small dir="ltr">${e(row.phone)}</small>` : '';
        return `<div class="row person"><span><strong dir="auto">${e(row.name)}</strong>${phone}${chats ? `<small dir="auto" title="${e(chats)}">${e(chats)}</small>` : ''}</span><span class="qt">${num(row.total)}</span>${when(at)}</div>`;
      }
      if (row.type === 'chat') {
        const s = A.summary(item);
        const info = [
          '<span class="mobile-count">' + count(s.messages, 'message') + '</span>',
          s.files && count(s.files, 'file'),
          s.warnings && count(s.warnings, 'gap'),
        ].filter(Boolean);
        return `<button class="row" data-key="${item.key}"><span class="identity">${icon(item.group ? 'group' : 'chat')}<span><strong dir="auto">${e(item.name)}</strong>${info.length ? '<small>' + info.join('<span class="sep"> · </span>') + '</small>' : ''}</span></span><span class="qt">${num(s.messages)}</span>${when(at)}</button>`;
      }
      const issue = A.status(m);
      const attach =
        issue && m.kind && m.kind !== 'view once'
          ? `<button class="link" data-attach="${item.key}:${i}" data-lock ${busy ? 'disabled' : ''}>Attach file</button>`
          : '';
      const files = (m.files || [])
        .map(
          (f, j) =>
            `<button class="link" data-file="${item.key}:${i}:${j}" ${f.missing ? 'disabled' : ''}>${e(f.name)} · ${A.fileLabel(f)}${f.missing ? '' : ' · ' + A.bytes(f.size)}</button>`,
        )
        .join('');
      const old = m.previous?.length
        ? '<details><summary>Previous text</summary>' +
          m.previous.map((s) => '<p dir="auto">' + e(s) + '</p>').join('') +
          '</details>'
        : '';
      const who = A.sender(item, m);
      const label = c
        ? '<b dir="auto">' + e(who || 'Unknown sender') + '</b>'
        : `<button class="link" dir="auto" data-key="${item.key}">${e(item.name)}</button>${who && who !== item.name ? '<b dir="auto">' + e(who) + '</b>' : ''}`;
      const warning =
        issue && issue !== 'Web image'
          ? '<small class="warn">' +
            e(files ? issue : [m.kind, m.name, issue].filter(Boolean).join(' · ')) +
            '</small>'
          : '';
      return `<article class="entry"><div class="byline">${label}${when(at)}</div>${m.body ? '<p dir="auto">' + e(m.body) + '</p>' : ''}${old}${files}${warning}${attach}</article>`;
    });
    $('#results').innerHTML =
      html.join('') ||
      '<p class="empty">' + (store.chats.length ? 'No matches' : 'No saved chats') + '</p>';
    $('#next').hidden = rows.length <= limit;
  }
  function reset() {
    limit = 60;
    render();
  }
  $('#query').oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(reset, 140);
  };
  $('#next').onclick = () => {
    limit += 60;
    render();
  };
  $('#tabs').onclick = (ev) => {
    const b = ev.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    thread = '';
    reset();
  };
  async function preview(ref) {
    const [key, i, j] = ref.split(':'),
      c = store.chats.find((c) => c.key === key),
      f = c.messages[i].files[j];
    const blob = await store.binary(c, f);
    objectUrl = URL.createObjectURL(blob);
    const kind = ['voice', 'audio', 'video'].includes(f.kind)
      ? f.kind
      : A.kind(f.path, f.mime || blob.type);
    const html =
      kind === 'photo'
        ? '<img class="preview" alt="" src="' + objectUrl + '">'
        : kind === 'video'
          ? '<video src="' + objectUrl + '" controls></video>'
          : ['voice', 'audio'].includes(kind)
            ? '<audio src="' + objectUrl + '" controls></audio>'
            : '';
    modal(
      'File',
      html +
        `<a href="${objectUrl}" download="${e(f.path)}" dir="auto">${e(f.name)} · ${A.bytes(f.size)}</a>`,
    );
  }
  $('#results').onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.file) return preview(b.dataset.file).catch(catchError);
    if (b.dataset.attach) {
      const [key, i] = b.dataset.attach.split(':');
      return pick(key, store.chats.find((c) => c.key === key).messages[i].id);
    }
    if (!b.dataset.key) return;
    previousQuery = $('#query').value;
    $('#query').value = '';
    thread = b.dataset.key;
    reset();
    $('#library').scrollIntoView({ block: 'start' });
  };
  $('#trail').onclick = (ev) => {
    if (ev.target.matches('[data-back]')) {
      $('#query').value = previousQuery;
      thread = '';
      reset();
    }
    if (ev.target.matches('[data-add]')) pick(thread);
  };
  async function webAccess() {
    try {
      const ok = await chrome.permissions.request({ origins: ['https://web.whatsapp.com/*'] });
      if (!ok) warn('Allow WhatsApp Web access to scan chats, or import a chat export.');
      return ok;
    } catch (err) {
      catchError(err);
      return false;
    }
  }
  async function start(rescan, opts, scope = null) {
    if (
      store.resume &&
      !['resume', 'pick', 'defaults'].includes(scope) &&
      !confirm('Replace the interrupted queue? Saved messages and files stay in the folder.')
    )
      return;
    if (busy || !(await webAccess())) return;
    if (dialog.open) dialog.close();
    await locked(async () => {
      controller = new AbortController();
      const { signal } = controller;
      $('#stop').hidden = $('#stop').disabled = false;
      await access(handle);
      signal.throwIfAborted();
      await store.load(signal);
      signal.throwIfAborted();
      if (opts) await store.saveOptions(opts);
      signal.throwIfAborted();
      progress('Connecting to WhatsApp Web…');
      const call = await A.connectTab();
      if (signal.aborted) {
        call('end').catch(() => {});
        return;
      }
      job = new A.Backup(
        store,
        call,
        (label) => {
          progress(label);
          if (job.report.ended) $('#stop').hidden = true;
        },
        canSkip,
      );
      if (scope === 'pick' || scope === 'defaults') {
        const rows = await job.choices();
        if (!signal.aborted) select(rows, scope === 'defaults');
      } else {
        await job.run(rescan, scope);
        $('#report').open = false;
      }
    });
  }
  $('#backup').onclick = () => start(false);
  $('#resume').onclick = () => start(false, null, 'resume');
  $('#current').onclick = () => start(false, null, 'current');
  $('#pickChats').onclick = () => start(false, null, 'pick');
  $('#skip').onclick = () => {
    job?.skip();
    canSkip(false);
    progress('Skipping chat…');
  };
  function stop() {
    if (!controller || controller.signal.aborted) return;
    $('#stop').disabled = true;
    controller.abort();
    job?.stop();
    progress('Stopped · Finishing local writes…');
  }
  $('#stop').onclick = stop;
  window.addEventListener('pagehide', stop);
  const orderSelect = (value) =>
    `<label>WhatsApp date order<select id="order">${[
      ['auto', 'Automatic'],
      ['mdy', 'Month / Day / Year'],
      ['dmy', 'Day / Month / Year'],
    ]
      .map(
        ([k, v]) =>
          '<option value="' + k + '" ' + (k === value ? 'selected' : '') + '>' + v + '</option>',
      )
      .join('')}</select></label>`;
  $('#options').onclick = () => {
    const opt = store.options;
    modal(
      'Backup options',
      `<button class="bordered" id="select">Default chats${opt.exclude.length ? ' · ' + opt.exclude.length + ' excluded' : ''}</button>
      <label class="check"><input id="files" type="checkbox" ${opt.files ? 'checked' : ''}>Download media and files</label>
      <label class="check"><input id="announcements" type="checkbox" ${opt.skipAnnouncements !== false ? 'checked' : ''}>Skip announcement groups</label>
      <label class="check"><input id="phones" type="checkbox" ${opt.profilePhones ? 'checked' : ''}>Read phone numbers from Contact info</label>
      ${orderSelect(opt.order)}
      <button class="primary" id="apply">Save options</button>
      <button id="full">Rescan older messages and files</button>
      <button id="build">Rebuild offline HTML</button>
      <small>Files are unencrypted. Images may be previews. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></small>`,
    );
    const prefs = () => ({
      ...store.options,
      files: $('#files').checked,
      skipAnnouncements: $('#announcements').checked,
      profilePhones: $('#phones').checked,
      order: $('#order').value,
    });
    $('#apply').onclick = () => {
      const options = prefs();
      dialog.close();
      write(() => store.saveOptions(options));
    };
    $('#full').onclick = () => start(true, prefs());
    $('#build').onclick = () => {
      const opt = prefs();
      dialog.close();
      write(async () => {
        await store.saveOptions(opt);
        progress('Rebuilding offline HTML…');
        await store.rebuild();
      });
    };
    $('#select').onclick = () => start(false, prefs(), 'defaults');
  };
  function select(items, defaults) {
    const rows = items.filter((t) => !t.announcement || store.options.skipAnnouncements === false);
    const omitted = items.length - rows.length;
    const skip = new Set(defaults ? store.options.exclude : rows.map(A.choice));
    modal(
      defaults ? 'Default chats' : 'Choose chats',
      `<input id="filter" type="search" placeholder="Filter names">
      <div class="bar"><button class="link" id="all">Select all</button><button class="link" id="none">Deselect all</button><button class="link" id="fresh">Unsaved only</button></div>
      <div id="picks"></div>
      ${defaults ? '' : '<label class="check"><input type="checkbox" id="older">Rescan older messages and files</label>'}
      <small>${omitted ? count(omitted, 'announcement group') + ' skipped. ' : ''}${defaults ? 'Exclusions apply to future updates. Saved history stays in the folder.' : 'For this backup only.'}</small>
      <button class="primary" id="saveChoices"></button>`,
    );
    const selected = () => rows.filter((t) => !skip.has(A.choice(t)));
    function updateCount() {
      const n = selected().length;
      $('#saveChoices').textContent = defaults
        ? 'Save selection · ' + n + ' / ' + rows.length
        : 'Back up ' + count(n, 'chat');
      $('#saveChoices').disabled = !defaults && !n;
    }
    function paintChoices() {
      const q = A.fold($('#filter').value);
      $('#picks').innerHTML = rows
        .map((t, i) =>
          A.fold(t.name).includes(q)
            ? `<label class="check"><input type="checkbox" value="${i}" ${skip.has(A.choice(t)) ? '' : 'checked'}><span dir="auto">${e(t.name)}</span><small>${t.area === 'archived' ? 'Archived' : t.group ? 'Group' : ''}</small></label>`
            : '',
        )
        .join('');
      updateCount();
    }
    $('#filter').oninput = paintChoices;
    $('#picks').onchange = (ev) => {
      const b = ev.target;
      skip[b.checked ? 'delete' : 'add'](A.choice(rows[b.value]));
      updateCount();
    };
    $('#all').onclick = () => {
      rows.forEach((t) => skip.delete(A.choice(t)));
      paintChoices();
    };
    $('#none').onclick = () => {
      rows.forEach((t) => skip.add(A.choice(t)));
      paintChoices();
    };
    $('#fresh').onclick = () => {
      rows.forEach((t) => skip.delete(A.choice(t)));
      for (const t of rows)
        if (
          store.chats.some(
            (c) => c.source === 'web' && c.name === t.name && c.renderedRows !== false,
          )
        )
          skip.add(A.choice(t));
      paintChoices();
    };
    $('#saveChoices').onclick = () => {
      if (!defaults) return start($('#older').checked, null, selected());
      dialog.close();
      write(() => store.saveOptions({ ...store.options, exclude: [...skip] }));
    };
    paintChoices();
  }
  function pick(key, messageId) {
    const input = $('#pick');
    input.value = '';
    input.multiple = !messageId;
    input.onchange = async () => {
      const files = [...input.files];
      if (!files.length) return;
      if (key)
        return write(async () => {
          const c = store.chats.find((x) => x.key === key);
          const saved = await A.addFiles(store, c, A.entries(files), progress, messageId);
          await store.commit(saved);
          await store.finish();
        });
      try {
        const data = await A.readImport(files);
        modal(
          'Import chat',
          `<label>Name<input required id="name" dir="auto" value="${e(data.name)}"></label><label class="check"><input type="checkbox" id="group">Group</label>${orderSelect(store.options.order)}<small>${data.attachments.length} files · Exports stay separate from web captures. Reuse the name to update an export.</small><button id="confirm" class="primary">Import</button>`,
        );
        $('#confirm').onclick = () => {
          const name = $('#name').value.trim(),
            group = $('#group').checked,
            order = $('#order').value;
          if (!name) return warn('Enter a name.');
          try {
            if (A.parseText(data.text, order).ambiguous)
              return warn('Choose month first or day first.');
          } catch (e) {
            return warn(e.message);
          }
          dialog.close();
          write(async () => {
            const c = await A.importChat(store, data, name, group, order, progress);
            await store.commit(c);
            await store.finish();
            thread = c.key;
            $('#query').value = '';
          });
        };
      } catch (err) {
        catchError(err);
      }
    };
    input.click();
  }
  $('#import').onclick = () => pick('');
  (async () => {
    try {
      handle = await A.remember();
      if (handle && (await handle.queryPermission({ mode: 'readwrite' })) === 'granted')
        await attach(handle);
    } catch (err) {
      catchError(err);
    }
    paint();
  })();
})();
