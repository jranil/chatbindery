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
    group: 'M3 20v-2c0-5 12-5 12 0v2M9 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8M16 5a3 3 0 0 1 0 6m1 3q5 0 5 6',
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
    if (err.name !== 'AbortError') warn(err.message || String(err));
  };
  async function locked(fn) {
    if (busy) return;
    busy = true;
    set('#alert', '');
    progress('Opening folder…');
    $('#actions').hidden = true;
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
      job = null;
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
  $('#expand').onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL('panel.html#reader') });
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
    const label = A.displayDate(at, store.options.layout);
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
    const skipped = announcements.length + manual.length + r.skipped;
    const phone = r.results.filter((s) => s.coverage === 'Older history on phone');
    const issue = r.errors.length || r.stopped;
    $('#report').className = issue ? 'attention' : '';
    $('#last').textContent = [
      r.stopped && 'Stopped',
      r.saved + ' saved',
      count(r.added, 'new message'),
      r.failed && r.failed + ' failed',
      skipped && skipped + ' skipped',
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
    for (const c of phone) add('Older history on phone', c.name);
    for (const c of r.results)
      if (c.warnings) add('Missing or incomplete messages', c.name + ' (' + c.warnings + ')');
    const lines = [
      A.displayDate(A.localTime(r.ended), store.options.layout),
      r.listed + ' listed',
      r.skipped + ' excluded',
    ];
    $('#details').innerHTML =
      '<div>' +
      e(lines.join(' · ')) +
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
      $('#choose').textContent = handle ? 'Reconnect folder' : 'Choose folder';
      $('#other').hidden = !handle;
      if (handle) $('#intro').textContent = handle.name + ' · Allow access to reopen your archive.';
      return;
    }
    $('#path').textContent = [handle.name !== store.root.name && handle.name, store.root.name]
      .filter(Boolean)
      .join(' / ');
    const selected = !!store.options.exclude.length;
    $('#backup').textContent = store.chats.some((c) => c.source === 'web')
      ? selected
        ? 'Update selected'
        : 'Update backup'
      : selected
        ? 'Back up selected'
        : 'Back up all';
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
  function exportDialog() {
    const state = filters();
    const scoped = !!thread || !!state.query || tab !== 'all';
    const contactView = !thread && tab === 'contacts';
    modal(
      'Export CSV',
      `<label>Include<select id="scope">
      ${scoped ? '<option value="view">' + (thread && !state.query ? 'This chat' : contactView ? 'Matching contacts' : 'Matching messages') + '</option>' : ''}
      <option value="messages">All messages</option><option value="contacts">All contacts</option>
    </select></label><small id="estimate"></small><button id="download" class="primary">Download CSV</button>`,
    );
    let rows, kind;
    const refresh = () => {
      const scope = $('#scope').value;
      kind = scope === 'view' ? (contactView ? 'contacts' : 'messages') : scope;
      const opts =
        scope === 'view'
          ? state
          : { tab: kind === 'contacts' ? 'contacts' : 'all', order: state.order };
      rows = A.libraryRows(store.chats, {
        ...opts,
        order: ['most', 'least'].includes(opts.order) ? 'new' : opts.order,
        messagesOnly: true,
      });
      $('#estimate').textContent =
        count(rows.length, kind === 'contacts' ? 'contact' : 'message') +
        ' · UTF-8 · ' +
        (kind === 'contacts'
          ? 'Numbers only where displayed.'
          : 'Includes file paths. Media stays in the archive.');
      $('#download').disabled = !rows.length;
    };
    $('#scope').onchange = refresh;
    refresh();
    $('#download').onclick = () => {
      const link = document.createElement('a');
      const url = URL.createObjectURL(A.csvFile(rows, kind));
      link.href = url;
      link.download = 'ChatBindery-' + kind + '-' + A.localTime(Date.now()).slice(0, 10) + '.csv';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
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
    const overview = !c && (contacts || (['all', 'group'].includes(tab) && !A.fold($('#query').value)));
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
      ? 'Search names and chats'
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
      if (row.type === 'contact')
        return `<div class="row person"><span><strong dir="auto">${e(row.name)}</strong><small dir="auto" title="${e(row.conversations.join(', '))}">${e(row.conversations.join(' · '))}</small></span><span class="qt">${num(row.total)}</span>${when(at)}</div>`;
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
            `<button class="link" data-file="${item.key}:${i}:${j}" ${f.missing ? 'disabled' : ''}>${e(f.name)} · ${A.bytes(f.size)}</button>`,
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
      return `<article class="entry"><div class="byline">${label}${when(at)}</div>${m.body ? '<p dir="auto">' + e(m.body) + '</p>' : ''}${old}${files}${issue ? '<small class="' + (issue === 'Web image' ? '' : 'warn') + '">' + e([m.kind, m.name, issue].filter(Boolean).join(' · ')) + '</small>' : ''}${attach}</article>`;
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
    const kind = A.kind(f.path, blob.type);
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
  async function start(rescan, opts) {
    if (!(await webAccess())) return;
    await write(async () => {
      if (opts) {
        const layoutChanged = opts.layout !== store.options.layout;
        await store.saveOptions(opts);
        if (layoutChanged) await store.rebuild();
      }
      progress('Connecting to WhatsApp Web…');
      job = new A.Backup(store, await A.connectTab(), progress, canSkip);
      $('#stop').hidden = false;
      await job.run(rescan);
      $('#report').open = false;
    });
  }
  $('#backup').onclick = () => start(false);
  $('#skip').onclick = () => {
    job?.skip();
    canSkip(false);
    progress('Skipping chat…');
  };
  $('#stop').onclick = () => {
    job?.stop();
    progress('Stopping…');
  };
  const orderSelect = (value) =>
    `<label>Source dates<select id="order">${[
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
    modal(
      'Backup options',
      `<button class="bordered" id="select">Choose chats · ${store.options.exclude.length} excluded</button><label class="check"><input id="files" type="checkbox" ${store.options.files ? 'checked' : ''}>Save available files</label>${orderSelect(store.options.order)}<small>Match the date order in WhatsApp.</small><label>Display dates<select id="layout"><option value="ymd">YYYY-MM-DD (ISO)</option><option value="ydm">YYYY-DD-MM</option></select></label><button class="primary" id="apply">Save options</button><button id="full">Rescan older messages and files</button><button id="build">Rebuild offline HTML</button><small>Files are unencrypted. Images may be previews. Check gaps before clearing chats. <a href="privacy.html" target="_blank" rel="noopener">Privacy</a></small>`,
    );
    $('#files')
      .closest('label')
      .insertAdjacentHTML(
        'afterend',
        '<label class="check"><input id="announcements" type="checkbox">Skip announcement groups</label>',
      );
    $('#layout').value = store.options.layout || 'ymd';
    $('#announcements').checked = store.options.skipAnnouncements !== false;
    const prefs = () => ({
      ...store.options,
      files: $('#files').checked,
      skipAnnouncements: $('#announcements').checked,
      order: $('#order').value,
      layout: $('#layout').value,
    });
    $('#apply').onclick = () => {
      const opt = prefs();
      dialog.close();
      write(async () => {
        const layoutChanged = opt.layout !== store.options.layout;
        await store.saveOptions(opt);
        if (layoutChanged) {
          progress('Updating HTML…');
          await store.rebuild();
        }
      });
    };
    $('#full').onclick = () => {
      const opt = prefs();
      dialog.close();
      start(true, opt);
    };
    $('#build').onclick = () => {
      const opt = prefs();
      dialog.close();
      write(async () => {
        await store.saveOptions(opt);
        progress('Rebuilding offline HTML…');
        await store.rebuild();
      });
    };
    $('#select').onclick = async () => {
      if (!(await webAccess())) return;
      const opt = prefs();
      dialog.close();
      write(async () => {
        const layoutChanged = opt.layout !== store.options.layout;
        await store.saveOptions(opt);
        if (layoutChanged) await store.rebuild();
        job = new A.Backup(store, await A.connectTab(), progress);
        $('#stop').hidden = false;
        const rows = await job.choices();
        select(rows);
      });
    };
  };
  function select(rows) {
    const skip = new Set(store.options.exclude);
    modal(
      'Choose chats',
      `<input id="filter" type="search" placeholder="Filter names"><div class="bar"><button class="link" id="all">Select all</button><button class="link" id="none">Deselect all</button><button class="link" id="fresh">New only</button></div><div id="picks"></div><small>New chats are included by default. Excluding a chat keeps its saved history.</small><button class="primary" id="saveChoices">Save</button>`,
    );
    const count = () =>
      ($('#saveChoices').textContent =
        'Save selection · ' + rows.filter((t) => !skip.has(A.choice(t))).length + ' / ' + rows.length);
    function paintChoices() {
      const q = A.fold($('#filter').value);
      $('#picks').innerHTML = rows
        .map((t, i) =>
          A.fold(t.name).includes(q)
            ? `<label class="check"><input type="checkbox" value="${i}" ${skip.has(A.choice(t)) ? '' : 'checked'}><span dir="auto">${e(t.name)}</span><small>${t.area === 'archived' ? 'Archived' : t.group ? 'Group' : ''}</small></label>`
            : '',
        )
        .join('');
      count();
    }
    $('#filter').oninput = paintChoices;
    $('#picks').onchange = (ev) => {
      const b = ev.target;
      skip[b.checked ? 'delete' : 'add'](A.choice(rows[b.value]));
      count();
    };
    $('#all').onclick = () => {
      skip.clear();
      paintChoices();
    };
    $('#none').onclick = () => {
      rows.forEach((t) => skip.add(A.choice(t)));
      paintChoices();
    };
    $('#fresh').onclick = () => {
      skip.clear();
      for (const t of rows)
        if (
          store.chats.some((c) => c.source === 'web' && c.name === t.name && c.renderedRows !== false)
        )
          skip.add(A.choice(t));
      paintChoices();
    };
    $('#saveChoices').onclick = () => {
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
