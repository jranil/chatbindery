const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
for (const lib of ['format', 'model', 'library', 'html', 'store', 'obsidian', 'backup'])
  require('../extension/' + lib + '.js');
const A = globalThis.Archive;
function directory(name = 'sandbox') {
  const map = new Map();
  const missing = () => new DOMException('Not found', 'NotFoundError');
  const dir = {
    name,
    kind: 'directory',
    map,
    async *values() {
      yield* map.values();
    },
    async getDirectoryHandle(n, { create = false } = {}) {
      if (!map.has(n) && create) map.set(n, directory(n));
      if (!map.has(n)) throw missing();
      return map.get(n);
    },
    async getFileHandle(n, { create = false } = {}) {
      if (!map.has(n) && create) {
        let current = new File([], n);
        const f = {
          name: n,
          kind: 'file',
          getFile: async () => current,
          createWritable: async () => {
            let next;
            return {
              async write(data) {
                next = new File([data], n);
              },
              async close() {
                if (f.fail) throw Error('disk full');
                current = next;
              },
              async abort() {},
            };
          },
        };
        map.set(n, f);
      }
      if (!map.has(n)) throw missing();
      return map.get(n);
    },
  };
  return dir;
}
const msg = (id, body = 'Body ' + id) => ({
  id,
  body,
  unknown: false,
  sender: 'S',
  stamp: '[16:00, 11/27/2026] S: ',
  mine: false,
});
const callFor =
  (pages, records = []) =>
  async (op, data) => {
    records.push(op);
    if (op === 'list') return { items: [{ index: 0, name: 'A', area: 'all' }], count: 1 };
    if (op === 'open') return { group: false };
    if (op === 'page') return { data: pages.shift(), atEnd: !pages.length };
  };
const collect = (s, pages, records, scan = false) =>
  new A.Backup(s, callFor(pages, records), () => {}).run(scan);
const read = async (dir, file) => (await (await dir.getFileHandle(file)).getFile()).text();
const setup = () => A.Store.connect(directory());
function runList(store, items, handler) {
  let current;
  const calls = [];
  const job = new A.Backup(
    store,
    async (op, t) => {
      if (op === 'list') return { items, count: items.length };
      if (op === 'open') {
        current = t;
        calls.push(t.name);
        return handler?.(t, job) || { group: !!t.group };
      }
      if (op === 'page') return { data: [msg(current.name)], atEnd: true };
    },
    () => {},
  );
  return { job, calls };
}
test('four chats then a rejected directory name, an announcement and a normal chat', async () => {
  const s = await setup(),
    chats = await s.root.getDirectoryHandle('Chats', { create: true });
  const dir = chats.getDirectoryHandle.bind(chats);
  const title = 'Studio | پیام‌های گروه';
  chats.getDirectoryHandle = async (name, opts) => {
    if (name.includes('Studio'))
      throw new TypeError(
        "Failed to execute 'getDirectoryHandle' on 'FileSystemDirectoryHandle': Name is not allowed.",
      );
    return dir(name, opts);
  };
  assert.doesNotMatch(A.component(title), /[\p{Cf}|]/u);
  const items = ['One', 'Two', 'Three', 'Four', title, 'Community news', 'Last'].map((name, i) => ({
    name,
    announcement: i === 5,
  }));
  const { job, calls } = runList(s, items);
  const r = await job.run();
  assert.deepEqual(r.errors, []);
  assert.equal(r.saved, 6);
  assert.deepEqual(r.announcements, ['Community news']);
  assert.ok(!calls.includes('Community news') && calls.at(-1) === 'Last');
  await s.load();
  const chat = s.chats.find((c) => c.name === title);
  assert.match(chat.dir, /^Chats\/chat-[a-f0-9-]+$/);
  assert.ok((await read(await s.folder(chat), 'index.html')).includes(title));
  const repeat = await runList(s, items).job.run();
  assert.equal(repeat.added, 0);
  assert.equal(s.chats.length, 6);
});
test('rejected binary name retries with safe path and preserves the original filename', async () => {
  const s = await setup(),
    c = A.newChat('Test');
  const files = await (await s.folder(c, true)).getDirectoryHandle('files', { create: true });
  const original = files.getFileHandle.bind(files);
  files.getFileHandle = (name, opts) => {
    if (name.includes('Test')) throw new TypeError('Name is not allowed.');
    return original(name, opts);
  };
  const f = await s.put(c, new Blob(['pdf']), { name: 'Test گزارش‌ها.pdf' });
  assert.match(f.path, /^file-[a-f0-9]+\.pdf$/);
  assert.equal(f.name, 'Test گزارش‌ها.pdf');
  assert.equal(await (await s.binary(c, f)).text(), 'pdf');
});
test('several failed chats, a timeout, manual skip and a header announcement all continue', async () => {
  const s = await setup();
  const items = ['a', 'b', 'c', 'd', 'timeout', 'skip', 'notice', 'last'].map((name) => ({ name }));
  const { job } = runList(s, items, (t, j) => {
    if (t.name.length === 1) throw new TypeError('Name is not allowed.');
    if (t.name === 'notice') return { announcement: true };
    if (t.name === 'skip') queueMicrotask(() => j.skip());
    if (['timeout', 'skip'].includes(t.name)) return new Promise(() => {});
  });
  job.readTimeout = 30;
  const r = await job.run();
  assert.equal(r.failed, 5);
  assert.equal(r.saved, 1);
  assert.equal(r.stopped, false);
  assert.deepEqual(r.manual, ['skip']);
  assert.deepEqual(r.announcements, ['notice']);
  assert.equal(s.chats[0].name, 'last');
});
test('new conversations go first, explicit stop and real permission failures still halt', async () => {
  const s = await setup();
  await collect(s, [[msg('a')]]);
  const items = [{ name: 'A' }, { name: 'B' }];
  const a = runList(s, items, () => {
    throw new DOMException('Access denied', 'NotAllowedError');
  });
  const report = await a.job.run();
  assert.deepEqual(a.calls, ['B']);
  assert.match(report.errors.at(-1), /paused/);
  const b = runList(s, items, (t, j) => {
    j.stop();
  });
  assert.equal((await b.job.run()).stopped, true);
  assert.deepEqual(b.calls, ['B']);
});
test('repair an earlier blank record once and never regress populated messages to placeholders', async () => {
  const s = await setup();
  const c = A.newChat('A');
  c.lastWeb = 'c';
  c.messages = [{ ...msg('a', ''), unknown: true }, msg('b'), msg('c')];
  await s.commit(c);
  const log = [];
  await collect(
    s,
    [
      [msg('b'), msg('c')],
      [msg('a'), { ...msg('b', ''), unknown: true }],
    ],
    log,
  );
  assert.equal(log.filter((op) => op === 'page').length, 2);
  assert.deepEqual(
    s.chats[0].messages.map((m) => m.body),
    ['Body a', 'Body b', 'Body c'],
  );
  assert.equal(A.summary(s.chats[0]).warnings, 0);
  assert.equal(A.status({ kind: 'voice', unknown: true }), 'File unavailable');
  assert.equal(s.chats[0].renderedRows, true);
});
test('Chrome 116+ side panel, WhatsApp-only permission and local scripts', () => {
  const base = path.join(__dirname, '../extension');
  const manifest = require('../extension/manifest.json');
  assert.equal(manifest.version, require('../package.json').version);
  assert.equal(manifest.host_permissions, undefined);
  assert.deepEqual(manifest.optional_host_permissions, ['https://web.whatsapp.com/*']);
  assert.deepEqual(manifest.permissions, ['sidePanel', 'scripting']);
  const panel = fs.readFileSync(path.join(base, manifest.side_panel.default_path), 'utf8');
  for (const m of panel.matchAll(/(?:src|href)="([^"]+)"/g))
    assert.ok(fs.existsSync(path.join(base, m[1])));
  for (const file of fs.readdirSync(base).filter((f) => f.endsWith('.js'))) {
    const code = fs.readFileSync(path.join(base, file), 'utf8');
    assert.doesNotMatch(code, /XMLHttpRequest|WebSocket|sendBeacon|localStorage|document\.cookie/);
    if (file !== 'reader.js') assert.doesNotMatch(code, /\bfetch\(/);
  }
});
test('history is reconstructed oldest first and later runs stop at a known message', async () => {
  const s = await setup();
  const run = await collect(s, [
    [msg('c'), msg('d')],
    [msg('b'), msg('c')],
    [msg('a'), msg('b')],
  ]);
  assert.deepEqual(run.errors, []);
  assert.equal(run.added, 4);
  const log = [];
  const update = await collect(
    s,
    [
      [msg('d'), msg('e')],
      [msg('c'), msg('d')],
    ],
    log,
  );
  assert.equal(update.added, 1);
  assert.equal(log.filter((x) => x === 'page').length, 1);
  assert.deepEqual(
    s.chats[0].messages.map((m) => m.id),
    ['a', 'b', 'c', 'd', 'e'],
  );
  const scan = await collect(
    s,
    [
      [msg('d'), msg('e')],
      [msg('c'), msg('d')],
    ],
    [],
    true,
  );
  assert.equal(scan.added, 0);
  assert.equal(s.chats[0].messages.length, 5);
});
test('deleted messages, edits and identical text with different IDs stay distinct', () => {
  const old = [msg('a', 'OK'), msg('b', 'OK'), msg('c', 'previous')];
  const result = A.merge(old, [
    msg('a', 'This message was deleted'),
    msg('c', 'corrected'),
    msg('d', 'OK'),
  ]);
  assert.deepEqual(
    result.map((m) => m.body),
    ['OK', 'OK', 'corrected', 'OK'],
  );
  assert.deepEqual(result[2].previous, ['previous']);
});
test('web stamps and Persian digits, ambiguous dates can be set explicitly', () => {
  const [a, b] = A.normalize([msg('id'), { ...msg('f'), stamp: '[۱۶:۴۵, ۱۱/۲۷/۲۰۲۶] S: ' }], 'auto');
  assert.equal(a.at, '2026-11-27T16:00');
  assert.equal(b.at, '2026-11-27T16:45');
  assert.equal(A.normalize([{ stamp: '[12:15, 3/4/2026] Jo: ' }], 'dmy')[0].at, '2026-04-03T12:15');
  assert.equal(A.fold('علي ۱۲۳'), 'علی 123');
});
test('moved chat or missing history gets an explicit issue and never overwrites the previous chat', async () => {
  const s = await setup();
  const run = await collect(s, [[msg('4')], [msg('1')]]);
  assert.ok(run.errors.length);
  assert.equal(s.chats[0].lastWeb, '');
  const base = callFor([]);
  const r = await new A.Backup(
    s,
    (op, d) => {
      if (op === 'open') throw Error('Chat moved');
      return base(op, d);
    },
    () => {},
  ).run();
  assert.match(r.errors[0], /Chat moved/);
  assert.equal(s.chats[0].messages.length, 2);
});
test('deselect, reload folder options, then reinclude without losing old chat', async () => {
  const s = await setup();
  await collect(s, [[msg('a')]]);
  await s.saveOptions({ ...s.options, exclude: [A.choice({ name: 'A', area: 'all' })] });
  const t = await A.Store.connect(s.root);
  assert.equal((await collect(t, [[msg('b')]])).skipped, 1);
  assert.equal(t.chats[0].messages.length, 1);
  await t.saveOptions({ ...t.options, exclude: [] });
  await collect(t, [[msg('b')]]);
  assert.equal(t.chats[0].messages.length, 2);
});
test('explicit file links, binary fidelity, missing file check, repair and safe names', async () => {
  const s = await setup(),
    c = A.newChat('CON', true);
  c.messages = [{ ...msg('one', ''), kind: 'voice' }];
  assert.match(c.dir, /^Groups\/_CON/);
  const file = new File(['raw bytes'], '../sound.opus', { type: 'audio/ogg' });
  const linked = await A.addFiles(s, c, A.entries([file]), () => {}, 'one');
  const saved = await s.commit(linked);
  await s.finish();
  const meta = saved.messages[0].files[0];
  assert.equal(await (await s.binary(saved, meta)).text(), 'raw bytes');
  assert.equal(A.status(saved.messages[0]), '');
  assert.ok((await read(await s.folder(saved), 'index.html')).includes('<audio'));
  const dir = await (await s.folder(saved)).getDirectoryHandle('files');
  dir.map.delete(meta.path);
  await s.load();
  assert.equal(A.status(s.chats[0].messages[0]), 'File missing');
  const repaired = await A.addFiles(s, s.chats[0], A.entries([file]), () => {}, 'one');
  assert.equal(A.status(repaired.messages[0]), '');
  const unsafe = await s.put(c, new Blob(['hi']), { name: '..\\script.html' });
  assert.ok(unsafe.path.endsWith('.html.bin'));
  assert.ok(!unsafe.path.includes('\\'));
});
test('unsafe paths, foreign folders and stale concurrent updates are rejected', async () => {
  const parent = directory(),
    foreign = await parent.getDirectoryHandle('Dayfile Archive', { create: true });
  await foreign.getFileHandle('index.html', { create: true });
  await assert.rejects(A.Store.connect(parent), /already in use/);
  const s = await setup(),
    c = A.newChat('Sample');
  c.messages = [msg('1')];
  const saved = await s.commit(c);
  await assert.rejects(s.commit({ ...saved, messages: [] }), /remove/);
  await assert.rejects(s.commit({ ...saved, updated: 'changed' }), /another window/);
  assert.throws(() => A.validate({ ...saved, dir: 'Chats/..' }, 'Chats/..'));
});
test('failed JSON write cannot erase previous saved history', async () => {
  const s = await setup();
  await collect(s, [[msg('a')]]);
  const c = s.chats[0],
    dir = await s.folder(c);
  const f = await dir.getFileHandle('messages.json');
  f.fail = true;
  await assert.rejects(s.commit({ ...c, messages: [...c.messages, msg('b')] }), /disk full/);
  await s.load();
  assert.deepEqual(
    s.chats[0].messages.map((m) => m.id),
    ['a'],
  );
});
test('offline search and transcript escape markup, contain no network calls, handle RTL', () => {
  const c = A.newChat('</script><img src=x> علي');
  c.messages = [msg('1', '<script>alert(1)</script> & ۱۲۳')];
  for (const html of [A.chatHTML(c), A.indexHTML([c])]) {
    assert.equal(html.match(/<script>/g).length, 1);
    assert.equal(html.match(/<\/script>/g).length, 1);
    assert.doesNotMatch(html, /<img src=x>|fetch\(/);
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
    const env = { document: { querySelector: () => ({}) } };
    vm.runInNewContext(script, env);
    assert.equal(vm.runInNewContext('fold("علي ۱۲۳")', env), 'علی 123');
  }
});
test('real ZIP export imports to readable group folder, repeat import stays idempotent', async () => {
  const zipName = 'WhatsApp Chat with Test.zip';
  const file = new File([fs.readFileSync(path.join(__dirname, zipName))], zipName);
  const data = await A.readImport([file]),
    s = await setup();
  for (let i = 0; i < 2; i++)
    await s.commit(await A.importChat(s, data, 'Test', true, 'dmy', () => {}));
  await s.finish();
  await s.load();
  assert.equal(s.chats.length, 1);
  const totals = A.aggregate(s.chats);
  assert.equal(totals.files, 2);
  assert.equal(totals.groups, 1);
  assert.equal(totals.messages, 3);
  assert.equal(totals.warnings, 1);
});
test('duplicate names require matching message IDs to join an existing history', () => {
  const c = A.newChat('Jo');
  c.messages = [msg('a')];
  assert.equal(A.findChat([c], { name: 'Jo', duplicate: true }, [msg('b')]), null);
  assert.equal(A.findChat([c], { name: 'Jo', duplicate: true }, [msg('a')]), c);
});

test('hide on chat 45, wait longer than the read timeout, resume the same page and finish all 145', async () => {
  const s = await setup();
  const items = Array.from({ length: 145 }, (_, index) => ({ name: 'Chat ' + (index + 1), index }));
  const labels = [];
  let current, visibility, pausedAt;
  const opens = [];
  const call = async (op, t) => {
    if (op === 'list') return { items, count: items.length };
    if (op === 'open') {
      current = t;
      opens.push(t.index);
      return { group: t.index % 3 === 0 };
    }
    if (op === 'page') {
      if (current.index === 44) {
        pausedAt = s.chats.length;
        visibility(true);
        await delay(65);
        visibility(false);
      }
      return { data: [msg(current.name)], atEnd: true };
    }
  };
  call.onVisibility = (cb) => {
    visibility = cb;
    return () => {
      visibility = null;
    };
  };
  const job = new A.Backup(s, call, (s) => labels.push(s));
  job.readTimeout = 25;
  const report = await job.run();
  assert.equal(pausedAt, 44);
  assert.equal(visibility, null);
  assert.ok(labels.some((m) => m.includes('Return to WhatsApp Web')));
  assert.deepEqual(
    opens,
    items.map((t) => t.index),
  );
  assert.deepEqual(report.errors, []);
  assert.equal(report.saved, 145);
  assert.equal(report.failed, 0);
  await s.load();
  assert.equal(s.chats.length, 145);
  assert.equal(s.last.added, 145);
});

test('the injected reader pauses before inspecting the page and wakes on visibility, skip or stop', async () => {
  const events = new EventTarget();
  events.hidden = true;
  let checks = 0;
  events.querySelector = () => {
    checks++;
    return null;
  };
  const states = [];
  const context = {
    document: events,
    chrome: {
      runtime: {
        sendMessage: async ({ hidden }) => {
          states.push(hidden);
        },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../extension/reader.js'), 'utf8'), context);
  const run = context.DayfileReader;
  const first = run('open', { area: 'all' });
  await delay(10);
  assert.equal(checks, 0);
  events.hidden = false;
  events.dispatchEvent(new Event('visibilitychange'));
  await assert.rejects(first, /Widen WhatsApp Web/);
  assert.ok(checks > 0);
  assert.deepEqual(states, [true, false]);
  events.hidden = true;
  const pending = run('open', { area: 'all' });
  await run('cancel');
  await assert.rejects(pending, /skipped/);
  const listing = run('list', 'all');
  await run('stop');
  await assert.rejects(listing, /Stopped/);
  await run('end');
  const before = states.length;
  events.dispatchEvent(new Event('visibilitychange'));
  assert.equal(states.length, before);
});

test('stop during a hidden list does not wait for a frozen browser tab', async () => {
  const s = await setup();
  let visibility;
  const call = async (op) => {
    if (op === 'list') {
      visibility(true);
      queueMicrotask(() => job.stop());
    }
    return new Promise(() => {});
  };
  call.onVisibility = (cb) => {
    visibility = cb;
  };
  const job = new A.Backup(s, call, () => {});
  const report = await job.run();
  assert.equal(report.stopped, true);
  assert.deepEqual(report.errors, []);
});

test('retry a late last row after reaching the bottom of a virtual chat list', async () => {
  const document = new EventTarget();
  document.querySelectorAll = () => [];
  const row = (index) => ({
    dataset: { chatlistIndex: String(index) },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ top: index * 64 }),
    querySelector: (selector) =>
      selector.includes('cell-frame-title') ? { title: 'Chat ' + index } : null,
    querySelectorAll: () => [],
  });
  let seeks = 0;
  const pane = {
    isConnected: true,
    clientHeight: 128,
    scrollHeight: 128,
    get scrollTop() {
      return 0;
    },
    set scrollTop(value) {
      if (value >= this.scrollHeight) seeks++;
    },
    getClientRects: () => [{}],
    getBoundingClientRect: () => ({ top: 0 }),
    querySelector: () => ({ getAttribute: () => '2' }),
    querySelectorAll: () => (seeks >= 2 ? [row(0), row(1)] : [row(0)]),
  };
  document.querySelector = (s) => (s === '#pane-side' ? pane : null);
  const ctx = { document, setTimeout: queueMicrotask };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../extension/reader.js'), 'utf8'), ctx);
  const list = await ctx.DayfileReader('list', 'all');
  assert.equal(list.items.length, 2);
  assert.equal(list.items[1].name, 'Chat 1');
  await ctx.DayfileReader('end');
});

test('a closed tab still stops the queue and retains completed chats', async () => {
  const s = await setup();
  const { job, calls } = runList(
    s,
    ['a', 'b', 'c'].map((name) => ({ name })),
    ({ name }) => {
      if (name === 'b') throw Error('No tab with id: 1');
    },
  );
  const r = await job.run();
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(r.saved, 1);
  assert.equal(r.failed, 1);
  assert.equal(s.chats[0].name, 'a');
});

test('temporary placeholders keep their order, persistent ones require a rescan', async () => {
  for (const recovered of [true, false]) {
    const s = await setup();
    const pages = [
      { data: [msg('b'), msg('d')], order: ['b', 'c', 'd'], pending: ['c'] },
      { data: recovered ? [msg('a'), msg('b'), msg('c')] : [msg('a'), msg('b')], atEnd: true },
    ];
    const base = callFor([]);
    const report = await new A.Backup(
      s,
      async (op, t) => (op === 'page' ? pages.shift() : base(op, t)),
      () => {},
    ).run();
    const c = s.chats[0];
    assert.deepEqual(
      c.messages.map((m) => m.id),
      recovered ? ['a', 'b', 'c', 'd'] : ['a', 'b', 'd'],
    );
    assert.equal(c.lastWeb, recovered ? 'd' : '');
    assert.equal(c.renderedRows, recovered);
    assert.equal(report.errors.length, recovered ? 0 : 1);
    if (!recovered) assert.match(report.errors[0], /1 message did not load/);
  }
});

test('recover a files-only folder, checkpoint before media and reuse bytes after interruption', async () => {
  const s = await setup();
  const c = A.newChat('A');
  const dir = await s.folder(c, true);
  const f = await s.put(c, new Blob(['hello']), { name: 'file.txt' });
  const files = await dir.getDirectoryHandle('files');
  const original = files.map.get(f.path);
  await s.load();
  assert.equal(s.incomplete.size, 1);
  assert.notEqual(s.startChat({ name: 'A', duplicate: true }, false).dir, c.dir);
  const attachment = { ...msg('z', ''), kind: 'document', name: 'file.txt', available: true };
  let checkpoint;
  const capture = async (interrupt) => {
    const base = callFor([[msg('a'), attachment]]);
    const call = async (op, data) => {
      if (op !== 'chunk') return base(op, data);
      checkpoint = JSON.parse(await read(dir, 'messages.json'));
      if (interrupt) throw Error('WhatsApp Web closed.');
      return { encoded: btoa('hello'), size: 5, mime: 'text/plain' };
    };
    return new A.Backup(s, call, () => {}).run();
  };
  const r = await capture(true);
  assert.equal(r.failed, 1);
  assert.equal(checkpoint.renderedRows, false);
  assert.equal(checkpoint.messages.length, 2);
  await s.load();
  assert.equal(s.incomplete.size, 0);
  const retry = await capture(false);
  assert.deepEqual(retry.errors, []);
  assert.equal(s.chats.length, 1);
  assert.equal(s.chats[0].dir, c.dir);
  assert.equal(s.chats[0].lastWeb, 'z');
  assert.equal(s.chats[0].messages.length, 2);
  assert.equal(files.map.size, 1);
  assert.equal(files.map.get(f.path), original);
  assert.equal(s.chats[0].messages[1].files[0].path, f.path);
});
test('an empty screen is retried without scrolling past a message', async () => {
  const s = await setup(),
    base = callFor([]),
    reads = [];
  const pages = [{ data: [] }, { data: [msg('a')], atEnd: true }];
  const call = async (op, d) => {
    if (op !== 'page') return base(op, d);
    reads.push(d);
    return pages.shift();
  };
  const report = await new A.Backup(s, call, () => {}).run();
  assert.deepEqual(reads, [false, 'retry']);
  assert.equal(report.saved, 1);
  assert.equal(report.failed, 0);
});
test('a blank older window keeps the new page and reports incomplete history', async () => {
  const s = await setup();
  const run = await collect(s, [[msg('head')], [], []]);
  assert.equal(run.results[0].partial, true);
  assert.equal(s.chats[0].lastWeb, '');
  assert.equal(s.chats[0].messages[0].id, 'head');
  const empty = await collect(s, [[], []]);
  assert.equal(empty.failed, 1);
  assert.equal(s.chats[0].messages.length, 1);
});
test('reuse original folder, handle and preferences when the parent is selected', async () => {
  const parent = directory();
  const old = await parent.getDirectoryHandle('Dayfile Archive', { create: true });
  const first = await A.Store.connect(old);
  await first.saveOptions({ ...first.options, exclude: ['one'] });
  await collect(first, [[msg('m')]]);
  const second = await A.Store.connect(parent);
  assert.equal(second.root, old);
  assert.equal(second.chats.length, 1);
  assert.deepEqual(second.options.exclude, ['one']);
  assert.equal(parent.map.has('ChatBindery Archive'), false);
  assert.equal((await setup()).root.name, 'ChatBindery Archive');
});

test('update reaches a saved ID across new pages even after the last message was deleted', async () => {
  const s = await setup();
  await collect(s, [[msg('a'), msg('b'), msg('c')]]);
  const { key, dir } = s.chats[0];
  // Simulate a 0.1 archive with only lastWeb and a message deleted on the phone.
  delete s.chats[0].recentWeb;
  const log = [];
  const result = await collect(
    s,
    [
      [msg('e'), msg('f')],
      [msg('b'), msg('d'), msg('e')],
      [msg('a'), msg('b')],
    ],
    log,
  );
  assert.equal(result.added, 3);
  assert.equal(log.filter((op) => op === 'page').length, 2);
  await s.load();
  const [c] = s.chats;
  assert.equal(c.dir, dir);
  assert.equal(c.key, key);
  assert.deepEqual(
    c.messages.map((m) => m.id),
    ['a', 'b', 'c', 'd', 'e', 'f'],
  );
  assert.equal(c.lastWeb, 'f');
  assert.equal((await collect(s, [[msg('e'), msg('f')]])).added, 0);
});
test('older gaps stay visible without forcing a rescan on every update', async () => {
  const s = await setup();
  await collect(s, [[msg('d')], [msg('a')]]);
  const log = [];
  const r = await collect(
    s,
    [
      [msg('d'), msg('e')],
      [msg('c'), msg('d')],
    ],
    log,
  );
  assert.equal(r.added, 1);
  assert.equal(log.filter((op) => op === 'page').length, 1);
  assert.equal(r.results[0].partial, true);
  const fixed = await collect(
    s,
    [
      [msg('d'), msg('e')],
      [msg('a'), msg('b'), msg('c'), msg('d')],
    ],
    [],
    true,
  );
  assert.deepEqual(fixed.errors, []);
  assert.equal(fixed.added, 2);
  assert.equal(s.chats[0].renderedRows, true);
});
test('Stop interrupts an unresponsive visible reader including cleanup, preserving completed chats', async () => {
  for (const blocked of ['list', 'open', 'page', 'chunk', 'profile']) {
    const s = await setup(),
      calls = [];
    const job = new A.Backup(
      s,
      async (op, item) => {
        calls.push(op);
        if (op === blocked || ['stop', 'end'].includes(op)) {
          if (op === blocked) queueMicrotask(() => job.stop());
          return new Promise(() => {});
        }
        if (op === 'list') return { items: [{ name: 'A' }, { name: 'B' }], count: 2, archived: true };
        if (op === 'open') return {};
        if (op === 'page')
          return { data: [{ ...msg('a'), available: blocked === 'chunk', kind: 'file' }], atEnd: true };
      },
      () => {},
    );
    const r = await job.run();
    assert.equal(r.stopped, true);
    assert.equal(r.saved, 0);
    assert.deepEqual(r.errors, []);
    assert.deepEqual(calls.slice(calls.indexOf(blocked) + 1), ['stop', 'end']);
    assert.equal(s.last.stopped, true);
  }
});
test('Stop during a commit finishes that chat, then opens no further chats', async () => {
  const s = await setup(),
    save = s.commit.bind(s);
  const { job, calls } = runList(s, [{ name: 'A' }, { name: 'B' }]);
  s.commit = async (c) => {
    job.stop();
    return save(c);
  };
  const r = await job.run();
  assert.deepEqual(calls, ['A']);
  await s.load();
  assert.equal(r.stopped, true);
  assert.equal(r.saved, 1);
  assert.equal(s.chats.length, 1);
});
test('new activity is checked first and announcement and file switches work both ways', async () => {
  const s = await setup();
  await collect(s, [[msg('a')]]);
  const items = [
    { name: 'News', announcement: true, group: true },
    { name: 'B' },
    { name: 'A', unread: true },
  ];
  for (const skip of [true, false]) {
    await s.saveOptions({ ...s.options, skipAnnouncements: skip, files: !skip });
    await s.load();
    const opened = [];
    let chunks = 0;
    const r = await new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'list') return { items, count: 3 };
        if (op === 'open') {
          opened.push(arg.name);
          assert.equal(arg.skipAnnouncements, skip);
          return { group: arg.group };
        }
        if (op === 'page')
          return { data: [{ ...msg(opened.at(-1)), kind: 'document', available: true }], atEnd: true };
        if (op === 'chunk') {
          chunks++;
          return { encoded: btoa('x'), size: 1, mime: 'text/plain' };
        }
      },
      () => {},
    ).run();
    assert.deepEqual(r.errors, []);
    assert.equal(opened[0], 'A');
    assert.equal(opened.includes('News'), !skip);
    assert.equal(chunks, skip ? 0 : 3);
  }
});
test('direct contact profile numbers persist in JSON, are optional and never come from groups', async () => {
  const s = await setup();
  const reads = [];
  let name;
  const run = () =>
    new A.Backup(
      s,
      async (op, data) => {
        if (op === 'list') return { items: [{ name: 'Ali' }, { name: 'Club', group: true }], count: 2 };
        if (op === 'open') {
          name = data.name;
          return { group: data.group };
        }
        if (op === 'page') return { data: [{ ...msg(name), sender: 'Ali' }], atEnd: true };
        if (op === 'profile') {
          reads.push(name);
          return '+۱ ۲۰۲ ۵۵۵ ۰۱۰۰';
        }
      },
      () => {},
    ).run();
  s.options.profilePhones = false;
  await run();
  assert.deepEqual(reads, []);
  s.options.profilePhones = true;
  await run();
  await s.load();
  await run();
  assert.deepEqual(reads, ['Ali']);
  const [person] = JSON.parse(await read(s.root, 'contacts.json'));
  assert.equal(person.name, 'Ali');
  assert.equal(person.phone, '+12025550100');
  assert.equal(person.conversations.length, 2);
  assert.equal(s.chats.find((c) => c.group).phone, undefined);
});

test('a moved chat is found again by name without retrying a duplicate or an announcement', async () => {
  for (const change of [{}, { duplicate: true }, { announcement: true }]) {
    const s = await setup(),
      attempts = [];
    let lists = 0;
    const job = new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'list')
          return {
            items: [{ area: 'all', name: 'A', index: lists++, ...(lists > 1 ? change : {}) }],
            count: 1,
          };
        if (op === 'open') {
          attempts.push(arg.index);
          if (!arg.index) throw Error('Chat moved or disappeared.');
          return { group: false };
        }
        if (op === 'page') return { data: [msg('1')], atEnd: true };
      },
      () => {},
    );
    const r = await job.run();
    assert.equal(r.listed, 1);
    assert.equal(r.failed, change.duplicate ? 1 : 0);
    assert.equal(r.announcements.length, change.announcement ? 1 : 0);
    assert.deepEqual(attempts, change.duplicate || change.announcement ? [0] : [0, 1]);
  }
});
test('repeat updates leave unchanged transcripts alone but save edits and new IDs', async () => {
  const s = await setup();
  await collect(s, [[msg('a'), msg('b')]]);
  const save = s.commit.bind(s);
  let writes = 0;
  s.commit = (c) => {
    writes++;
    return save(c);
  };
  await collect(s, [[msg('a'), msg('b')]]);
  assert.equal(writes, 0);
  await collect(s, [[msg('b', 'Edited')]]);
  assert.equal(writes, 1);
  await collect(s, [[msg('b', 'Edited'), msg('d')]]);
  assert.equal(writes, 2);
  assert.equal(s.chats[0].messages.at(-1).id, 'd');
});
test('a failed Contact info lookup cannot discard the completed chat', async () => {
  const s = await setup(),
    base = callFor([[msg('a')]]);
  const r = await new A.Backup(
    s,
    async (op, data) => {
      if (op === 'profile') throw Error('No field');
      return base(op, data);
    },
    () => {},
  ).run();
  assert.equal(r.saved, 1);
  assert.equal(s.chats[0].phone, undefined);
  assert.match(r.errors[0], /Contact info/);
});
test('late cleanup from a stopped reader cannot cancel a replacement session', async () => {
  const document = new EventTarget();
  document.hidden = true;
  const context = { document, crypto, chrome: { runtime: { sendMessage: async () => {} } } };
  const script = fs.readFileSync(path.join(__dirname, '../extension/reader.js'), 'utf8');
  const a = vm.runInNewContext(script, context);
  const b = vm.runInNewContext(script, context);
  const run = context.DayfileReader;
  const listing = run('list', 'all', b);
  await assert.rejects(run('end', null, a), /session changed/);
  await run('stop', null, b);
  await assert.rejects(listing, /Stopped/);
});
test('announcement recognition covers localized names, avatar icons, header subtitles and preview text', () => {
  const code = fs.readFileSync(path.join(__dirname, '../extension/reader.js'), 'utf8');
  const detect = vm.runInNewContext(
    code.replace('  return session;\n})();', '  return isAnnouncement;\n})();'),
    { document: new EventTarget() },
  );
  const container = (node, localName = 'div') => ({ localName, querySelectorAll: () => [node] });
  assert.equal(detect(container({ dataset: { icon: 'ic-megaphone-filled' } }), 'Company'), true);
  assert.equal(
    detect(container({ dataset: { testid: 'community-announcement-group' } }), 'Company'),
    true,
  );
  assert.equal(detect(container({ getAttribute: () => 'Announcements · Studio' }), 'Studio'), true);
  assert.equal(
    detect(container({ textContent: 'Announcements', matches: () => true }, 'header'), 'Team'),
    true,
  );
  assert.equal(
    detect(container({ getAttribute: () => 'Announcements', closest: () => true }), 'Team'),
    false,
  );
  assert.equal(detect(null, 'اطلاعیه‌ها | تیم'), true);
  assert.equal(detect(null, 'Company announcements discussion'), false);
});

test('the Chrome bridge uses the active reader session when injection returns no value', async (t) => {
  const session = crypto.randomUUID();
  const calls = [];
  t.after(() => {
    delete globalThis.chrome;
    delete globalThis.DayfileReader;
  });
  globalThis.DayfileReader = { session };
  globalThis.chrome = {
    tabs: {
      query: async () => [{ id: 3, url: 'https://web.whatsapp.com/' }],
      sendMessage: async (id, msg) => calls.push([id, msg.session, msg.type]),
    },
    scripting: {
      executeScript: async ({ files, func, args }) => {
        if (files) return [{}];
        if (!args) return [{ result: func() }];
        calls.push(args);
        return [{ result: { value: 42 } }];
      },
    },
  };
  const call = await A.connectTab();
  assert.equal(await call('page', false), 42);
  await call('stop');
  assert.deepEqual(calls, [
    ['page', false, session],
    [3, session, 'dayfile-stop'],
    ['stop', null, session],
  ]);
});

test('open-chat backup never lists other chats, preserves exclusions and retries older missing files', async () => {
  const s = await setup();
  const clip = { ...msg('clip', ''), kind: 'audio', downloadable: true };
  const old = A.newChat('A');
  old.archived = true;
  old.messages = [clip, msg('last')];
  old.lastWeb = 'last';
  old.renderedRows = true;
  await s.commit(old);
  const exclude = [A.choice({ area: 'all', name: 'A' })];
  await s.saveOptions({ ...s.options, exclude });
  const events = [];
  async function run() {
    const pages = [
      [msg('last'), msg('new')],
      [clip, msg('last')],
    ];
    return new A.Backup(
      s,
      async (op, data) => {
        events.push(op);
        if (op === 'selected') return { name: 'A', openChat: true };
        if (op === 'open') {
          assert.ok(data.openChat);
          return {};
        }
        if (op === 'page') return { data: pages.shift(), atEnd: !pages.length };
        if (op === 'download') return { available: true, kind: 'audio', name: 'clip.mp3' };
        if (op === 'chunk') return { encoded: btoa('123'), size: 3, mime: 'audio/mpeg' };
      },
      () => {},
    ).run(false, 'current');
  }
  const r = await run();
  assert.equal(r.saved, 1);
  assert.equal(r.added, 1);
  assert.deepEqual(
    events.filter((x) => ['download', 'page', 'list', 'chunk'].includes(x)),
    ['page', 'page', 'download', 'chunk'],
  );
  await s.load();
  const [chat] = s.chats;
  assert.equal(chat.archived, true);
  assert.equal(chat.dir, old.dir);
  assert.equal(chat.messages[0].files[0].name, 'clip.mp3');
  assert.equal(await (await s.binary(chat, chat.messages[0].files[0])).text(), '123');
  assert.deepEqual(s.options.exclude, exclude);
  events.length = 0;
  const again = await run();
  assert.equal(again.added, 0);
  assert.deepEqual(
    events.filter((x) => ['download', 'page', 'list', 'chunk'].includes(x)),
    ['page'],
  );
});
test('one-off selection includes only requested chats even if the list changes', async () => {
  const s = await setup();
  const t = { name: 'A', area: 'all' };
  const archived = { name: 'Z', area: 'archived' };
  s.options.exclude = [A.choice(t)];
  for (const scope of [[t], [archived], [t, archived]]) {
    const names = [];
    let name;
    const r = await new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'list')
          return {
            items: arg === 'all' ? [t, { area: 'all', name: 'B' }] : [archived],
            count: 1,
            archived: arg === 'all',
          };
        if (op === 'open') {
          name = arg.name;
          names.push(name);
          return {};
        }
        if (op === 'page') return { data: [msg(name)], atEnd: true };
      },
      () => {},
    ).run(false, scope);
    assert.deepEqual(
      names,
      scope.map((item) => item.name),
    );
    assert.deepEqual(r.errors, []);
    assert.deepEqual(s.options.exclude, [A.choice(t)]);
  }
  const missing = await runList(s, [{ area: 'all', name: 'Other' }]).job.run(false, [t]);
  assert.equal(missing.saved, 0);
  assert.equal(missing.failed, 1);
});
test('file gaps stay recoverable. View-once items, disabled files and complete downloads are left alone', async () => {
  const s = await setup();
  const items = ['view once', 'voice', 'audio', 'video', 'document', 'file'].map((kind, i) => ({
    ...msg(kind, ''),
    kind,
    downloadable: true,
    name: i === 4 ? 'book.pdf' : '',
  }));
  const actions = [];
  const bytes = Uint8Array.from([0, 1, 2, 127, 255, 65]);
  const run = async () =>
    new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'list') return { items: [{ name: 'A', area: 'all' }], count: 1 };
        if (op === 'open') return {};
        if (op === 'page') return { data: items, atEnd: true };
        if (op === 'download') {
          actions.push(arg.id);
          if (arg.id === 'voice') throw Error('No longer available');
          return { available: true, name: arg.id === 'document' ? 'book.pdf' : '' };
        }
        if (op === 'chunk') {
          const { id, offset } = arg;
          if (id === 'file' && offset) return null;
          return {
            encoded: Buffer.from(bytes.slice(offset, offset + 3)).toString('base64'),
            size: bytes.length,
            mime:
              { audio: 'audio/mpeg', video: 'video/mp4', document: 'application/pdf' }[id] ||
              'text/plain',
          };
        }
      },
      () => {},
    ).run();
  s.options.files = false;
  await run();
  assert.deepEqual(actions, []);
  s.options.files = true;
  const r = await run();
  assert.deepEqual(actions, ['voice', 'audio', 'video', 'document', 'file']);
  assert.equal(r.results[0].files, 3);
  assert.equal(r.results[0].warnings, 3);
  await s.load();
  const [chat] = s.chats;
  assert.equal(chat.messages[4].files[0].name, 'book.pdf');
  for (const m of chat.messages) {
    assert.equal('downloadable' in m, false);
    if (m.files)
      assert.deepEqual(new Uint8Array(await (await s.binary(chat, m.files[0])).arrayBuffer()), bytes);
  }
  actions.length = 0;
  await run();
  assert.deepEqual(actions, ['voice', 'file']);
});
test('Stop during a pending media download cancels the queue and keeps a readable checkpoint', async () => {
  const s = await setup(),
    calls = [];
  const job = new A.Backup(
    s,
    async (op, arg) => {
      calls.push(op);
      if (op === 'list') return { items: [{ name: 'A' }, { name: 'B' }], count: 2 };
      if (op === 'open') return {};
      if (op === 'page')
        return { data: [{ ...msg('m'), kind: 'video', downloadable: true }], atEnd: true };
      if (op === 'download') {
        queueMicrotask(() => job.stop());
        return new Promise(() => {});
      }
    },
    () => {},
  );
  assert.equal((await job.run()).stopped, true);
  assert.deepEqual(calls, ['list', 'open', 'page', 'download', 'stop', 'end']);
  await s.load();
  assert.equal(s.chats[0].messages[0].body, 'Body m');
  assert.equal(s.chats[0].messages[0].files, undefined);
});

test('unnamed binary downloads use document, image, audio and video headers for the extension', async () => {
  const s = await setup();
  const samples = [
    ['document', '%PDF-1.7', 'pdf'],
    ['document', '\xff\xd8\xff\xe1', 'jpg'],
    ['document', '\0\0\0\x34ftypheic', 'heic'],
    ['document', '\0\0\0\x18ftypmif1', 'heif'],
    ['document', '\0\0\0\x18ftypavif', 'avif'],
    ['voice', 'OggS OpusHead', 'ogg'],
    ['audio', 'ID3abc', 'mp3'],
    ['video', '\0\0\0\x18ftypmp42', 'mp4'],
    ['audio', '\0\0\0\x18ftypM4A ', 'm4a'],
  ];
  const pages = [
    samples.map(([kind], index) => ({ ...msg(String(index), ''), kind, available: true })),
  ];
  const call = callFor(pages);
  const r = await new A.Backup(
    s,
    async (op, data) => {
      if (op !== 'chunk') return call(op, data);
      const binary = samples[Number(data.id)][1];
      return { size: binary.length, mime: 'application/octet-stream', encoded: btoa(binary) };
    },
    () => {},
  ).run();
  assert.equal(r.downloaded, samples.length);
  assert.deepEqual(
    s.chats[0].messages.map((m) => m.files[0].path.split('.').at(-1)),
    samples.map((x) => x[2]),
  );
});

test('a player with an unreadable video URL falls back to Download once', async () => {
  const s = await setup();
  const base = callFor([[{ ...msg('vid', ''), kind: 'video', available: true }]]);
  let requested = 0;
  const call = async (op, data) => {
    if (op === 'download') {
      requested++;
      assert.deepEqual(data, { id: 'vid', retry: true });
      return { available: true, kind: 'video', name: 'video.mp4' };
    }
    if (op === 'chunk') return requested ? { encoded: btoa('data'), size: 4, mime: 'video/mp4' } : null;
    return base(op, data);
  };
  const r = await new A.Backup(s, call, () => {}).run();
  assert.equal(r.downloaded, 1);
  assert.equal(requested, 1);
  assert.equal(s.chats[0].messages[0].files[0].name, 'video.mp4');
});

test('update looks past a saved boundary to repair legacy media, then resumes incremental reads', async () => {
  const store = await setup();
  const voice = { ...msg('old-voice', ''), kind: 'voice' };
  const clip = { ...msg('old-video', ''), kind: 'video' };
  const chat = A.newChat('A');
  chat.messages = [
    msg('first'),
    { ...voice, fileIssue: 'control' },
    { ...clip, fileIssue: 'control' },
    msg('overlap'),
    msg('tail'),
  ];
  chat.lastWeb = 'tail';
  chat.recentWeb = ['tail'];
  chat.renderedRows = true;
  await store.commit(chat);
  const actions = [];
  async function run(rescan = false) {
    const pages = [
      [msg('overlap'), msg('tail'), msg('new')],
      [{ ...voice, downloadable: true }, { ...clip, downloadable: true }, msg('overlap')],
      [msg('first'), voice],
    ];
    const call = callFor(pages, actions);
    return new A.Backup(
      store,
      async (op, data) => {
        if (op === 'download') {
          actions.push(data.id);
          if (data.id === clip.id && !rescan) return { issue: 'menu' };
          return { available: true, name: data.id === clip.id ? 'video.mp4' : 'voice.ogg' };
        }
        if (op === 'chunk')
          return {
            encoded: btoa('abcd'),
            size: 4,
            mime: data.id === voice.id ? 'audio/ogg' : 'video/mp4',
          };
        return call(op, data);
      },
      () => {},
    ).run(rescan);
  }
  const first = await run();
  assert.equal(first.added, 1);
  assert.equal(first.downloaded, 1);
  assert.equal(store.chats[0].messages[1].fileIssue, undefined);
  assert.equal(actions.filter((a) => a === 'page').length, 2);
  assert.equal(A.status(store.chats[0].messages[2]), 'Download option missing');
  actions.length = 0;
  await run();
  assert.equal(actions.filter((a) => a === 'page').length, 1);
  assert.equal(actions.includes(voice.id), false);
  const repair = await run(true);
  assert.equal(repair.downloaded, 1);
  assert.equal(actions.includes(voice.id), false);
  await store.load();
  assert.equal(store.chats[0].messages.length, 6);
  assert.equal(store.chats[0].messages[2].fileIssue, undefined);
  const html = A.chatHTML(store.chats[0]);
  assert.match(html, /<audio controls/);
  assert.match(html, /<video controls/);
  assert.doesNotMatch(html, /Download option missing|File unavailable/);
});
test('update repairs named document timeouts beyond the boundary without repeated deep scans', async () => {
  const store = await setup();
  const doc = (name) => ({ ...msg(name, ''), name, kind: 'document', downloadable: true });
  const image = doc('Camera.JPG.jpeg');
  const slow = doc('Trip.HEIC');
  const chat = A.newChat('A', true);
  chat.messages = [
    msg('start'),
    { ...image, fileIssue: 'timeout' },
    { ...slow, fileIssue: 'timeout' },
    msg('tail'),
  ];
  chat.lastWeb = 'tail';
  chat.renderedRows = true;
  await store.commit(chat);
  const calls = [];
  async function run(rescan = false) {
    const base = callFor([[msg('tail')], [image, slow, msg('tail')], [msg('start'), image]], calls);
    const job = new A.Backup(
      store,
      async (op, data) => {
        if (op === 'download') {
          calls.push(data.id);
          if (data.id === slow.id && !rescan) return { issue: 'timeout' };
          return { available: true, name: data.id };
        }
        if (op === 'chunk') return { encoded: btoa('test'), size: 4, mime: 'image/jpeg' };
        return base(op, data);
      },
      () => {},
    );
    return job.run(rescan);
  }
  store.options.files = false;
  await run();
  assert.equal(calls.filter((c) => c === 'page').length, 1);
  store.options.files = true;
  calls.length = 0;
  assert.equal((await run()).downloaded, 1);
  assert.equal(calls.filter((c) => c === 'page').length, 2);
  await store.load();
  assert.equal(A.status(store.chats[0].messages[1]), '');
  assert.equal(A.status(store.chats[0].messages[2]), 'Download timed out');
  calls.length = 0;
  await run();
  assert.equal(calls.filter((c) => c === 'page').length, 1);
  assert.equal((await run(true)).downloaded, 1);
  assert.ok(!calls.includes(image.id));
  assert.equal(store.chats[0].messages.length, 4);
  assert.doesNotMatch(A.chatHTML(store.chats[0]), /Download timed out/);
});
test('a recovered preview clears a stale timeout and stays labeled as a web image', () => {
  const photo = { ...msg('photo', ''), kind: 'photo' };
  const preview = { path: 'preview.jpg', name: 'preview.jpg', preview: true, size: 4 };
  const [saved] = A.merge([{ ...photo, fileIssue: 'timeout' }], [{ ...photo, files: [preview] }]);
  assert.equal(saved.fileIssue, undefined);
  assert.equal(A.status(saved), 'Web image');
});
test('a replacement voice note clears the stale missing file and plays by type', () => {
  const before = {
    ...msg('v', ''),
    kind: 'voice',
    fileIssue: 'read',
    files: [{ missing: true, path: 'lost.ogg', name: 'lost.ogg', size: 2 }],
  };
  const after = {
    ...msg('v', ''),
    kind: 'voice',
    files: [{ path: 'new.mp4', name: 'new.mp4', size: 7, mime: 'audio/mp4', kind: 'voice' }],
  };
  const messages = A.merge([before], [after]);
  assert.deepEqual(messages[0].files, after.files);
  assert.equal(A.status(messages[0]), '');
  const html = A.chatHTML({ ...A.newChat('Test'), messages });
  assert.match(html, /<audio controls preload="none" src="files\/new.mp4"/);
  assert.doesNotMatch(html, /lost.ogg/);
});

test('a voice note gone from the web stays in the archive without forcing another full scan', async () => {
  const store = await setup();
  const chat = A.newChat('A');
  chat.messages = [msg('first'), { ...msg('gone', ''), kind: 'voice' }, msg('middle'), msg('tail')];
  chat.renderedRows = true;
  chat.lastWeb = 'tail';
  await store.commit(chat);
  const pages = () => [
    [msg('middle'), msg('tail')],
    [msg('first'), msg('middle')],
  ];
  const actions = [];
  await collect(store, pages(), actions);
  assert.equal(actions.filter((op) => op === 'page').length, 2);
  const archived = store.chats[0].messages.find((m) => m.id === 'gone');
  assert.equal(A.status(archived), 'Message no longer visible');
  actions.length = 0;
  await collect(store, pages(), actions);
  assert.equal(actions.filter((op) => op === 'page').length, 1);
  assert.equal(store.chats[0].messages.length, 4);
});

test('default update skips a complete, unchanged sidebar row and checks changed or ambiguous rows', async () => {
  const s = await setup();
  const item = { area: 'all', index: 0, name: 'A', previewKey: 'previous' };
  let messages = [msg('a')];
  const operations = [];
  const run = async (rescan = false, scope = null) => {
    operations.length = 0;
    return new A.Backup(
      s,
      async (op, arg) => {
        operations.push(op);
        if (op === 'list') return { items: [{ ...item }], count: 1 };
        if (op === 'open') return { group: false, previewKey: item.previewKey };
        if (op === 'page') return { data: messages, atEnd: true };
        if (op === 'profile') return '';
      },
      () => {},
    ).run(rescan, scope);
  };
  assert.equal((await run()).saved, 1);
  await s.load();
  const steady = await run();
  assert.equal(steady.unchanged, 1);
  assert.equal(steady.saved, 0);
  assert.ok(!operations.some((op) => ['open', 'page', 'profile'].includes(op)));
  await run(false, [item]);
  assert.ok(operations.includes('page'));
  assert.ok(!operations.includes('profile'));
  await run(true);
  assert.ok(operations.includes('profile'));
  for (const field of ['unread', 'duplicate']) {
    item[field] = true;
    await run();
    assert.ok(operations.includes('open'));
    delete item[field];
  }
  messages = [msg('a'), msg('b')];
  item.previewKey = 'changed';
  assert.equal((await run()).added, 1);
  assert.equal((await run()).unchanged, 1);
  delete item.previewKey;
  await run();
  assert.ok(operations.includes('page'));
  assert.equal(s.chats[0].previewKey, undefined);
});

test('incomplete archives and missing bytes always get checked even if the sidebar preview matches', async () => {
  for (const incomplete of [
    { renderedRows: false },
    { unknown: true },
    { missing: true },
    { missingProfile: true },
  ]) {
    const s = await setup();
    const c = A.newChat('A');
    c.messages = [{ ...msg('a'), unknown: !!incomplete.unknown }];
    if (incomplete.missing)
      c.messages[0].files = [{ name: 'a.pdf', size: 20, path: 'a.pdf', missing: true }];
    c.lastWeb = 'a';
    c.renderedRows = incomplete.renderedRows !== false;
    c.profileChecked = !incomplete.missingProfile;
    c.previewKey = 'preview';
    await s.commit(c);
    const calls = [];
    const base = callFor([[msg('a')]], calls);
    const report = await new A.Backup(
      s,
      async (op, data) => {
        if (op === 'list')
          return { items: [{ area: 'all', name: 'A', previewKey: 'preview' }], count: 1 };
        return base(op, data);
      },
      () => {},
    ).run();
    assert.equal(report.unchanged, 0);
    assert.ok(calls.includes('page'));
  }
});

test('the same saved web ID at the tail stops history even if its content is unsupported', async () => {
  const s = await setup();
  const tail = { ...msg('call', ''), unknown: true };
  await collect(s, [[msg('first'), tail]]);
  const calls = [];
  const r = await collect(s, [[tail], [msg('first'), tail]], calls);
  assert.equal(r.added, 0);
  assert.equal(calls.filter((op) => op === 'page').length, 1);
  assert.ok(!calls.includes('profile'));
  assert.equal(s.chats[0].messages.length, 2);
});

test('sidebar checks ignore unread and current-minute previews and change with the date or body', async () => {
  const script = fs.readFileSync(path.join(__dirname, '../extension/reader.js'), 'utf8');
  const { sidebarPreview, previewKey } = vm.runInNewContext(
    script.replace('  return session;\n})();', '  return { sidebarPreview, previewKey };\n})();'),
    {
      document: new EventTarget(),
      crypto,
      TextEncoder,
      Date: class extends Date {
        constructor() {
          super(2026, 11, 16, 15, 24, 10);
        }
      },
    },
  );
  const key = (stamp, body = 'Hello', unread = false) =>
    previewKey(
      sidebarPreview(
        {
          innerText: ['Ada', stamp, body].join('\n'),
          querySelector: () => ({ innerText: body, querySelectorAll: () => [] }),
        },
        { name: 'Ada', unread },
      ),
    );
  assert.equal(await key('15:24'), '');
  assert.equal(await key('3:24 PM'), '');
  assert.equal(await key('۱۵:۲۴'), '');
  assert.equal(await key('15:22', 'Hello', true), '');
  assert.equal(await key('unknown'), '');
  assert.equal(await key('15:22', ''), '');
  const baseline = await key('15:22');
  assert.match(baseline, /^[0-9a-f]{64}$/);
  assert.equal(await key('15:22'), baseline);
  assert.notEqual(await key('15:22', 'Changed'), baseline);
  assert.notEqual(await key('Yesterday'), baseline);
  assert.notEqual(await key('12/14/2026'), await key('12/15/2026'));
});

test('Obsidian folder is self-contained, dated, searchable, and safe to copy inside another vault', async () => {
  const s = await setup();
  const chat = A.newChat('Mira [work] #1 (print)');
  const group = A.newChat('تیم طراحی | #۱', true);
  const pdf = await s.put(chat, new Blob(['%PDF-1.5'], { type: 'application/pdf' }), {
    name: 'agenda (1) #draft.pdf',
    kind: 'document',
  });
  const voice = await s.put(group, new Blob(['OggS local'], { type: 'audio/ogg' }), {
    name: 'voice.opus',
    kind: 'voice',
  });
  const repeat = await s.put(chat, new Blob(['OggS local'], { type: 'audio/ogg' }), {
    name: 'other.ogg',
    kind: 'voice',
  });
  const payload = await s.put(chat, new Blob(['![[secret]]']), {
    name: 'attachment.md',
    kind: 'document',
  });
  chat.phone = '+12025550125';
  chat.messages = [
    { ...msg('1', 'start'), sender: chat.name, at: '2026-11-09T13:10', files: [pdf, repeat, payload] },
    {
      ...msg(
        '2',
        '![[secret]]\n![pixel](https://example.org/p.png)\n<img src="https://example.org/">\n#topic',
      ),
      at: '2026-12-01T13:11',
      previous: ['before'],
    },
    { ...msg('3', ''), files: [{ name: 'missing.pdf', path: 'missing.pdf', size: 2, missing: true }] },
  ];
  group.messages = [{ ...msg('4', 'سلام'), sender: 'مهسا', at: '2026-12-02T17:02', files: [voice] }];
  await s.commit(chat);
  await s.commit(group);
  const result = await A.exportObsidian(s);
  assert.deepEqual(result, { chats: 2, written: 4, files: 3, copied: 3, missing: 1, protected: [] });
  const root = s.root.map.get('Obsidian');
  const files = root.map.get('Attachments');
  assert.equal(files.map.size, 3);
  assert.ok([...files.map.keys()].some((k) => k.endsWith('.md.bin')));
  const index = await read(root, 'ChatBindery.md');
  const contacts = await read(root, 'Contacts.md');
  assert.match(index, /## Chats/);
  assert.match(index, /## Groups/);
  assert.match(contacts, /\+12025550125/);
  const chatNote = [...root.map.get('Chats').map.keys()][0];
  const groupNote = [...root.map.get('Groups').map.keys()][0];
  const body = await read(root.map.get('Chats'), chatNote);
  const team = await read(root.map.get('Groups'), groupNote);
  assert.ok(body.indexOf('## 2026-12-01') < body.indexOf('## 2026-11-09'));
  assert.match(body, /Previous text/);
  assert.match(body, /Missing file/);
  assert.doesNotMatch(body, /!\[\[secret|!\[pixel|<img|^#topic/m);
  assert.match(team, /سلام/);
  assert.match(team, /مهسا/);
  assert.match(team, /!\[\]\(\.\.\/Attachments\/.*\.ogg\)/);
  // Follow every generated Markdown link from two different vault depths.
  for (const base of ['', 'My vault/Archive/']) {
    const allPaths = new Set([
      base + 'ChatBindery.md',
      base + 'Contacts.md',
      base + 'Chats/' + chatNote,
      base + 'Groups/' + groupNote,
      ...[...files.map.keys()].map((n) => base + 'Attachments/' + n),
    ]);
    for (const [dir, note] of [
      ['', index],
      ['', contacts],
      ['Chats', body],
      ['Groups', team],
    ]) {
      const refs = [...note.matchAll(/(?<!\\)\]\(([^)\n]+)\)/g)];
      assert.ok(refs.length > 0);
      for (const [, url] of refs) {
        const resolved = path.posix.normalize(base + dir + (dir ? '/' : '') + decodeURIComponent(url));
        assert.ok(allPaths.has(resolved), resolved);
      }
    }
  }
  const again = await A.exportObsidian(s);
  assert.equal(again.written, 0);
  assert.equal(again.copied, 0);
});

test('Obsidian refresh extends generated notes, preserves edits and refuses unrelated folders', async () => {
  const s = await setup();
  const a = A.newChat('Same'),
    b = A.newChat('Same');
  a.messages = [msg('a')];
  b.messages = [msg('b')];
  await s.commit(a);
  await s.commit(b);
  await A.exportObsidian(s);
  const root = s.root.map.get('Obsidian'),
    notes = root.map.get('Chats');
  assert.equal(notes.map.size, 2);
  const [one, two] = [...notes.map.keys()];
  const original = await read(notes, one);
  await A.storeIO.write(notes, one, original + 'Personal annotation\n');
  await A.storeIO.write(root, 'Personal.md', 'Leave me alone');
  for (const c of s.chats) c.messages.push(msg('new', 'Latest change'));
  const r = await A.exportObsidian(s);
  assert.deepEqual(r.protected, ['Chats/' + one]);
  assert.equal(await read(notes, one), original + 'Personal annotation\n');
  assert.equal(await read(root, 'Personal.md'), 'Leave me alone');
  assert.match(await read(notes, two), /Latest change/);
  assert.equal((await A.exportObsidian(s)).written, 0);
  root.map.delete('.chatbindery.json');
  await assert.rejects(A.exportObsidian(s), /already in use/);
  assert.equal(await read(root, 'Personal.md'), 'Leave me alone');
});

test('Obsidian export can stop before copying files and resume without touching archive data', async () => {
  const s = await setup();
  const c = A.newChat('Ada');
  const file = await s.put(c, new Blob(['abc']), { kind: 'document', name: 'page.pdf' });
  c.messages = [{ ...msg('one'), files: [file] }];
  await s.commit(c);
  const controller = new AbortController();
  await assert.rejects(
    A.exportObsidian(s, () => controller.abort(), controller.signal),
    { name: 'AbortError' },
  );
  const result = await A.exportObsidian(s);
  assert.equal(result.copied, 1);
  const dir = s.root.map.get('Obsidian').map.get('Attachments');
  await A.storeIO.write(dir, [...dir.map.keys()][0], 'xyz');
  await assert.rejects(A.exportObsidian(s), /Changed attachment/);
  assert.equal(await (await s.binary(c, file)).text(), 'abc');
});
