const { test } = require('node:test');
const assert = require('node:assert/strict');
const { A, setup, msg, read, runList, callFor } = require('./archive-fixture.cjs');
const noop = () => {};
const documentRow = (id) => ({ ...msg(id), kind: 'document', name: id + '.pdf', available: true });
const bytes = (s) => ({ encoded: btoa(s), size: s.length, mime: 'application/pdf' });
const raw = (c) => c.messages.map((m) => m.id);
const filesDir = async (s, c) => (await s.folder(c)).getDirectoryHandle('files');
test('shared previews, absent files and messages with no download have distinct counts', () => {
  const preview = { path: 'photo.jpg', preview: true };
  const lost = { path: 'receipt.pdf', missing: true };
  const c = A.newChat('Synthetic');
  c.messages = [
    { ...msg('a'), kind: 'photo', files: [preview] },
    { ...msg('b'), kind: 'photo', files: [preview] },
    { ...documentRow('c'), files: [lost] },
    { ...documentRow('d'), files: [lost] },
    documentRow('e'),
  ];
  const { counts, issues } = A.inventory([c]);
  assert.equal(counts.previews, 1);
  assert.equal(counts.previewOnly, 2);
  assert.equal(counts.missing, 1);
  assert.equal(counts.unsaved, 1);
  assert.equal(counts.retry, 3);
  assert.deepEqual(issues, { absent: 1, unsaved: 1 });
});
test('retry keeps cleared chats intact, reports them separately and omits names in diagnostics', async () => {
  const s = await setup();
  const c = await s.commit({ ...A.newChat('Cleared client'), messages: [documentRow('receipt')] });
  const { job, calls } = runList(s, [{ name: 'Unrelated' }]);
  const report = await job.run(false, 'retry');
  assert.deepEqual(calls, []);
  assert.equal(report.failed, 0);
  assert.equal(report.targets, 0);
  assert.deepEqual(report.unlisted, ['Cleared client']);
  await s.load();
  assert.equal(s.chats[0].transcriptHash, c.transcriptHash);
  const log = A.diagnostics(s);
  assert.equal(log.lastRun.unlisted, 1);
  assert.equal(log.lastRun.causes.unlisted, 1);
  assert.doesNotMatch(JSON.stringify(log), /Cleared client|receipt|Unrelated/);
});
async function example() {
  const s = await setup();
  const c = A.newChat('A', true);
  const row = documentRow('report');
  const f = await s.put(c, new Blob(['%PDF-a']), row);
  c.messages.push({ ...row, files: [f] });
  c.coverage = 'Reached top of web chat';
  c.renderedRows = true;
  c.lastWeb = 'report';
  c.previewKey = 'old-preview';
  return { s, c: await s.commit(c), f, dir: await filesDir(s, c) };
}
test('verify upgrades both 0.3.0 filename forms, distinguishes unknown files and checks each path once', async () => {
  const { s, c, f, dir } = await example();
  const original = f.hash;
  delete f.hash;
  const preview = { ...f, path: 'file-' + original.slice(0, 24) + '.jpg', preview: true };
  const manual = { ...f, path: 'manual.pdf' };
  for (const meta of [preview, manual]) await A.storeIO.write(dir, meta.path, '%PDF-a');
  c.messages.push(
    { ...documentRow('copy'), files: [f] },
    { ...msg('p'), kind: 'photo', files: [preview] },
    { ...documentRow('other'), files: [manual] },
    { ...msg('missing'), kind: 'video', fileIssue: 'timeout' },
    { ...msg('once'), kind: 'view once' },
  );
  await s.commit(c);
  const reopened = await A.Store.connect(s.root);
  const v = await reopened.verify();
  assert.deepEqual([v.checked, v.verified, v.unverified], [3, 2, 1]);
  await reopened.load();
  const [saved] = reopened.chats;
  for (const m of saved.messages.slice(0, 3)) assert.equal(m.files[0].hash, original);
  assert.equal(saved.messages[3].files[0].hash, undefined);
  assert.equal(A.status(saved.messages[3]), 'No saved checksum');
  assert.deepEqual(A.inventory([saved]).counts, {
    originals: 2,
    previews: 1,
    missing: 0,
    unsaved: 1,
    corrupt: 0,
    unverified: 1,
    retry: 1,
    previewOnly: 1,
    viewOnce: 1,
  });
  const html = await read(await s.folder(c), 'index.html');
  assert.match(html, /Original · /);
  assert.match(html, /Preview · /);
  assert.match(html, /Unverified/);
  const csv = await A.csvFile(A.libraryRows([saved], { messagesOnly: true }), 'messages').text();
  assert.match(csv, /File status/);
  assert.match(csv, /"Preview"/);
  assert.match(csv, /Original · Unverified/);
});
test('verify detects truncation, deletion and same-size corruption, persists results and accepts restoration', async () => {
  const { s, c, f, dir } = await example();
  for (const [data, status] of [
    ['%PDF-z', 'File checksum mismatch'],
    ['x', 'File size changed'],
    [null, 'File missing'],
  ]) {
    if (data) await A.storeIO.write(dir, f.path, data);
    else dir.map.delete(f.path);
    await s.load();
    const result = await s.verify();
    assert.equal(result.verified, 0);
    assert.equal(data ? result.corrupt : result.missing, 1);
    await s.load();
    const [chat] = s.chats;
    assert.equal(A.status(chat.messages[0]), status);
    assert.equal(A.summary(chat).files, 0);
    const html = await read(await s.folder(c), 'index.html');
    assert.ok(!html.includes('href="files/'));
    assert.ok(html.includes(status));
    const index = JSON.parse(await read(s.root, 'index.json'));
    assert.equal(index.totals.warnings, 1);
    assert.equal(index.totals.files, 0);
    await A.storeIO.write(dir, f.path, '%PDF-a');
    await s.load();
    assert.equal((await s.verify()).verified, 1);
    assert.equal(A.status(s.chats[0].messages[0]), '');
  }
});
test('verify cancels without publishing a partial success and Obsidian rejects undetected corruption', async () => {
  const { s, f, dir } = await example();
  const before = await s.verify();
  await A.storeIO.write(dir, f.path, 'broken');
  const signal = new AbortController();
  await assert.rejects(
    s.verify(() => signal.abort(), signal.signal),
    { name: 'AbortError' },
  );
  assert.deepEqual(s.verification, before);
  await assert.rejects(A.exportObsidian(s), /checksum mismatch/);
});
test('write verification rejects a same-length mutation before linking the file', async () => {
  const { s, c, dir } = await example();
  const get = dir.getFileHandle.bind(dir);
  dir.getFileHandle = async (...args) => {
    const handle = await get(...args);
    if (args[1]?.create) handle.getFile = async () => new File(['altered'], args[0]);
    return handle;
  };
  await assert.rejects(s.put(c, new Blob(['content']), { name: 'bad.txt' }), /verification failed/);
});
test('targeted retry preserves different bytes, skips healthy messages and leaves update boundaries alone', async () => {
  const { s, c, f, dir } = await example();
  c.messages.push({ ...msg('view'), kind: 'view once' }, msg('tail'));
  await s.commit(c);
  await A.storeIO.write(dir, f.path, '%PDF-b');
  await s.verify();
  const operations = [];
  const run = (data) =>
    new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'list') return { items: [{ name: 'Other' }, { name: 'A' }], count: 2 };
        if (op === 'open') {
          operations.push(arg.name);
          return { group: true };
        }
        if (op === 'page') {
          operations.push('page');
          return {
            data: [
              { ...documentRow('report'), body: 'Changed' },
              documentRow('new'),
              documentRow('view'),
            ],
          };
        }
        if (op === 'chunk') {
          operations.push(arg.id);
          return bytes(data);
        }
      },
      noop,
    ).run(false, 'retry');
  const wrong = await run('%PDF-w');
  assert.equal(wrong.recovered, 0);
  assert.equal(wrong.causes.changed, 1);
  assert.equal(wrong.unresolved, 1);
  assert.equal(dir.map.size, 1);
  const fixed = await run('%PDF-a');
  assert.equal(fixed.recovered, 1);
  assert.equal(fixed.unresolved, 0);
  assert.equal(fixed.downloaded, 1);
  await s.load();
  const [chat] = s.chats;
  assert.deepEqual(raw(chat), ['report', 'view', 'tail']);
  assert.equal(chat.lastWeb, 'report');
  assert.equal(chat.previewKey, c.previewKey);
  assert.equal(chat.coverage, c.coverage);
  assert.equal(chat.messages[0].body, 'Body report');
  assert.equal(chat.messages[0].files.length, 1);
  assert.notEqual(chat.messages[0].files[0].path, f.path);
  assert.equal(await read(dir, f.path), '%PDF-b');
  assert.equal(await read(dir, chat.messages[0].files[0].path), '%PDF-a');
  assert.equal((await s.verify()).verified, 1);
  assert.equal((await run('unused')).targets, 0);
  assert.deepEqual(operations, ['A', 'page', 'report', 'A', 'page', 'report']);
});
test('retry ignores phone imports, manual attachments, exclusions, duplicate names and view once', async () => {
  const s = await setup();
  const items = [
    'Normal',
    'Excluded',
    'Announcements',
    'Duplicate',
    'Phone',
    'Manual',
    'Private',
  ].map((name) => ({
    name,
    area: 'all',
    duplicate: name === 'Duplicate',
    announcement: name === 'Announcements',
  }));
  for (const { name } of items) {
    const c = A.newChat(name, false, name === 'Phone' ? 'export' : 'web');
    c.messages.push({
      ...msg(name === 'Manual' ? 'file:manual' : name),
      kind: name === 'Private' ? 'view once' : 'voice',
    });
    await s.commit(c);
  }
  s.options.exclude = [A.choice(items[1])];
  const { job, calls } = runList(s, items);
  const report = await job.run(false, 'retry');
  assert.deepEqual(calls, ['Normal']);
  assert.equal(report.unresolved, 1);
  assert.deepEqual(report.announcements, ['Announcements']);
  assert.equal(report.skipped, 1);
  assert.equal(report.causes.selection, 1);
  s.options.files = false;
  const disabled = runList(s, items);
  await disabled.job.run(false, 'retry');
  assert.deepEqual(disabled.calls, []);
});
test('preview upgrades are optional and a missing web row remains available for later retry', async () => {
  const { s, c } = await example();
  c.messages[0].files[0].preview = true;
  c.messages.push({ ...msg('gone'), kind: 'voice' });
  await s.commit(c);
  let chunks = 0;
  const run = (previews) => {
    const base = callFor([[documentRow('report')]]);
    return new A.Backup(
      s,
      async (op, arg) => {
        if (op === 'chunk') {
          chunks++;
          return bytes('full');
        }
        return base(op, arg);
      },
      noop,
    ).run(false, { retry: true, previews });
  };
  assert.equal((await run(false)).targets, 1);
  assert.equal(chunks, 0);
  const report = await run(true);
  assert.equal(chunks, 1);
  assert.equal(report.recovered, 1);
  assert.equal(report.unresolved, 1);
  assert.equal(report.causes.row, 1);
  assert.equal(A.status(s.chats[0].messages[1]), 'Message no longer visible');
  assert.equal(s.chats[0].messages[0].files.length, 2);
});
test('diagnostics are built from fixed fields and reason codes, never raw or injected archive data', async () => {
  const { s } = await example();
  const secret = 'Ada +123456789 /home/report.pdf https://private.invalid/';
  s.chats[0].name = secret;
  s.chats[0].messages.push({ ...msg(secret, secret), kind: 'voice', fileIssue: secret });
  s.last = {
    errors: [secret],
    results: [{ name: secret }],
    added: secret,
    causes: { [secret]: 9, read: secret, timeout: 2 },
    private: secret,
  };
  s.verification = { checked: secret, ended: secret, extra: secret };
  const log = A.diagnostics(s, Error('disk full ' + secret));
  assert.deepEqual(log.lastRun.causes, { timeout: 2, space: 1 });
  assert.equal(log.lastRun.added, 0);
  const disconnected = A.diagnostics(null, Error('Cannot read ' + secret + '/messages.json.'));
  assert.equal(disconnected.lastRun.causes.unreadable, 1);
  assert.doesNotMatch(JSON.stringify(disconnected), /Ada|123456789|private/);
  assert.deepEqual(log.issues, { unavailable: 1 });
  assert.doesNotMatch(
    JSON.stringify(log),
    /Ada|123456789|report|https|private|home|pdf|Body|hidden/,
  );
});

test('edited transcript fails verification, remains readable and cannot overwrite a recoverable copy', async () => {
  const { s, c } = await example();
  const folder = await s.folder(c);
  const original = await read(folder, 'messages.json');
  const changed = original.replace('Body report', 'B0dy report');
  assert.notEqual(original, changed);
  await A.storeIO.write(folder, 'messages.json', changed);
  const check = await s.verify();
  assert.equal(check.damagedTranscripts, 1);
  assert.equal(check.verified, 0);
  await s.load();
  assert.ok(s.damaged.has(c.key));
  assert.equal(A.diagnostics(s).issues.transcript, 1);
  await assert.rejects(s.commit(c), /Transcript checksum mismatch/);
  await assert.rejects(A.exportObsidian(s), /Transcript checksum mismatch/);
  const html = await read(folder, 'index.html');
  await s.rebuild();
  assert.equal(await read(folder, 'index.html'), html);
  assert.equal(await read(folder, 'messages.json'), changed);
  await A.storeIO.write(folder, 'messages.json', original);
  await s.load();
  assert.equal(s.damaged.size, 0);
  assert.equal((await s.verify()).transcripts, 1);
});

test('partial optional logs never prevent reconnecting or erase a saved transcript', async () => {
  const { s, c } = await example();
  for (const value of ['{', '', { results: [], errors: [42] }]) {
    await A.storeIO.write(s.root, 'last-run.json', value);
    await s.load();
    assert.equal(s.last, null);
    assert.match(s.notes[0], /last-run/);
    assert.equal(s.chats[0].transcriptHash, c.transcriptHash);
  }
});

test('a corrupt legacy attachment cannot establish its own checksum during upgrade', async () => {
  const { s, c, f, dir } = await example();
  const folder = await s.folder(c);
  delete c.transcriptHash;
  delete f.hash;
  await A.storeIO.write(folder, 'messages.json', c);
  await A.storeIO.write(dir, f.path, '%PDF-x');
  await s.load();
  const checked = await s.verify();
  assert.equal(checked.corrupt, 1);
  assert.equal(checked.legacyTranscripts, 1);
  assert.equal(s.chats[0].messages[0].files[0].hash, undefined);
  await s.load();
  assert.equal(A.status(s.chats[0].messages[0]), 'File checksum mismatch');
});

test('opt-in preview retries request the original from the menu and never relabel preview bytes', async () => {
  const { s, c } = await example();
  c.messages[0].files[0].preview = true;
  await s.commit(c);
  const calls = [];
  const base = callFor([[{ ...documentRow('report'), kind: 'photo', preview: true }]]);
  const r = await new A.Backup(
    s,
    async (op, arg) => {
      if (op === 'download') {
        calls.push(arg);
        return { available: true, preview: true };
      }
      if (op === 'chunk') calls.push('unexpected chunk');
      return base(op, arg);
    },
    noop,
  ).run(false, { retry: true, previews: true });
  assert.deepEqual(calls, [{ id: 'report', retry: true }]);
  assert.equal(r.recovered, 0);
  assert.equal(r.unresolved, 1);
  assert.equal(A.status(s.chats[0].messages[0]), 'Web image');
});
