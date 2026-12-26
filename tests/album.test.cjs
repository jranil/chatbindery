const { test } = require('node:test');
const assert = require('node:assert/strict');
const { A, setup, msg, read } = require('./archive-fixture.cjs');
const album = (n) => ({
  ...msg('grid', 'One caption'),
  kind: 'album',
  albumSize: n,
  downloadable: true,
});
const data = (i) => 'png contents of photo ' + i;
async function scan(
  s,
  { scope = 'current', failed = [], preview = [], stopAt, changed, pages = [[album(4)]] } = {},
) {
  const calls = [];
  let current,
    count = 0;
  const job = new A.Backup(
    s,
    async (op, arg) => {
      const item = { name: 'A', area: 'all', index: 0, group: true };
      if (op === 'list') return { items: [item], count: 1 };
      if (op === 'selected') return { ...item, openChat: true };
      if (op === 'open') return { group: true };
      if (op === 'page') {
        const rows = pages[count++] || [];
        return {
          data: structuredClone(rows),
          atEnd: count === pages.length,
          pos: pages.length - count,
        };
      }
      if (op === 'download') {
        current = arg.albumIndex;
        calls.push(current);
        if (failed.includes(current)) return { issue: 'menu' };
        if (current === stopAt) {
          queueMicrotask(() => job.stop());
          return new Promise(() => {});
        }
        return {
          available: true,
          kind: 'photo',
          name: 'group.png',
          preview: preview.includes(current),
        };
      }
      if (op === 'chunk') {
        const value = current === changed ? 'different bytes' : data(current);
        return { encoded: btoa(value), size: value.length, mime: 'image/png' };
      }
    },
    () => {},
  );
  const report = await job.run(false, scope);
  assert.deepEqual(report.errors, []);
  return { report, count, calls, row: s.chats[0].messages[0] };
}

test('album update checks legacy photos once past the boundary and reuses the matching file', async () => {
  const s = await setup();
  const c = A.newChat('A', true);
  const old = await s.put(c, new Blob([data(2)], { type: 'image/png' }), {
    kind: 'photo',
    preview: true,
  });
  c.messages = [
    { ...msg('grid', 'One caption'), kind: 'photo', name: old.name, files: [old] },
    msg('overlap'),
    msg('tail'),
  ];
  c.lastWeb = 'tail';
  c.renderedRows = true;
  c.recentWeb = ['tail'];
  await s.commit(c);
  const pages = [
    [msg('overlap'), msg('tail')],
    [album(4), msg('overlap')],
  ];
  const { row, count, calls } = await scan(s, { pages });
  assert.equal(count, 2);
  assert.deepEqual(calls, [0, 1, 2, 3]);
  assert.equal(row.files.length, 4);
  assert.equal(row.files[2].path, old.path);
  assert.equal(row.files[2].preview, false);
  assert.equal(row.name, undefined);
  assert.equal(s.chats[0].messages.length, 3);
  const dir = await s.folder(c);
  assert.equal((await dir.getDirectoryHandle('files')).map.size, 4);
  const html = await read(dir, 'index.html');
  const csv = await A.csvFile(A.libraryRows(s.chats, { messagesOnly: true })).text();
  for (const f of row.files) {
    assert.ok(html.includes(encodeURIComponent(f.path)));
    assert.ok(csv.includes(f.path));
  }
  const vault = await A.exportObsidian(s);
  assert.equal(vault.copied, 4);
  assert.equal(vault.missing, 0);
  await s.load();
  const next = await scan(s, { pages });
  assert.equal(next.count, 1);
  assert.deepEqual(next.calls, []);
});

test('partial albums show gaps and retry only absent items, then optional originals', async () => {
  const s = await setup();
  const { row } = await scan(s, { failed: [1, 3], preview: [2] });
  assert.deepEqual(
    row.files.map((f) => f.albumIndex),
    [0, 2],
  );
  assert.match(A.status(row), /2 of 4/);
  assert.equal(A.inventory(s.chats).counts.unsaved, 2);
  assert.equal(A.inventory(s.chats).counts.retry, 1);
  assert.equal((await A.exportObsidian(s)).missing, 2);
  // The grid undercounts by one. The saved viewer count still includes the last item.
  const repair = await scan(s, { scope: 'retry', pages: [[album(3)]] });
  assert.deepEqual(repair.calls, [1, 3]);
  assert.deepEqual(
    repair.row.files.map((f) => f.albumIndex),
    [0, 1, 2, 3],
  );
  assert.equal(A.inventory(s.chats).counts.previewOnly, 1);
  assert.equal(A.inventory(s.chats).counts.unsaved, 0);
  assert.equal(A.retryable(repair.row), false);
  assert.equal(A.needsFile(repair.row), true);
  const upgrade = await scan(s, { scope: { retry: true, previews: true } });
  assert.deepEqual(upgrade.calls, [2]);
  assert.equal(upgrade.row.files.length, 4);
  assert.equal(A.status(upgrade.row), '');
  assert.equal(A.needsFile(upgrade.row), false);
  assert.equal((await s.verify()).verified, 4);
});

test('album repair checks the checksum of the missing position and keeps other originals intact', async () => {
  const s = await setup();
  const { row } = await scan(s);
  const dir = await (await s.folder(s.chats[0])).getDirectoryHandle('files');
  await A.storeIO.write(dir, row.files[1].path, 'corrupt');
  assert.equal((await s.verify()).corrupt, 1);
  const bad = await scan(s, { scope: 'retry', changed: 1 });
  assert.deepEqual(bad.calls, [1]);
  assert.equal(bad.report.unresolved, 1);
  assert.ok(bad.row.files[1].missing);
  assert.equal(await read(dir, row.files[1].path), 'corrupt');
  const repaired = await scan(s, { scope: 'retry' });
  assert.deepEqual(repaired.calls, [1]);
  assert.equal(repaired.report.recovered, 1);
  assert.deepEqual(
    repaired.row.files.map((f) => f.hash),
    row.files.map((f) => f.hash),
  );
  assert.equal((await s.verify()).verified, 4);
});

test('disabling downloads and stopping mid-album preserve positions for resume and retry', async () => {
  for (const retry of [false, true]) {
    const s = await setup();
    const pages = [[album(12)]];
    if (retry) {
      s.options.files = false;
      const first = await scan(s, { pages });
      assert.deepEqual(first.calls, []);
      assert.equal(A.inventory(s.chats).counts.unsaved, 12);
      s.options.files = true;
    }
    const stopped = await scan(s, { pages, scope: retry ? 'retry' : 'current', stopAt: 9 });
    assert.ok(stopped.report.stopped);
    await s.load();
    assert.equal(s.chats[0].messages[0].files.length, 9);
    const resume = await scan(s, { pages, scope: 'resume' });
    assert.deepEqual(resume.calls, [9, 10, 11]);
    assert.equal(resume.row.files.length, 12);
    assert.equal((await s.verify()).verified, 12);
    assert.equal(s.resume, null);
  }
});
