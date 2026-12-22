const { test } = require('node:test');
const assert = require('node:assert/strict');
const { A, setup, msg, read, runList } = require('./archive-fixture.cjs');
const noop = () => {};
const rows = (start, end) =>
  Array.from({ length: end - start + 1 }, (_, i) => msg(String(start + i)));
const item = (name, index = 0, area = 'all') => ({ name, index, area, group: true });
const packet = (s) => ({ encoded: btoa(s), size: s.length, mime: 'text/plain' });

test('resume after Stop restores a picked queue despite list reordering, with no repeat of finished chats', async () => {
  const s = await setup();
  const items = ['First', 'Second', 'Other'].map((name, i) => item(name, i));
  const stop = runList(s, items, (t, job) => {
    if (t.name === 'Second') job.stop();
  });
  const interrupted = await stop.job.run(true, items.slice(0, 2));
  assert.ok(interrupted.stopped);
  assert.equal(interrupted.saved, 1);
  const reopened = await A.Store.connect(s.root);
  assert.equal(reopened.resume.rescan, true);
  assert.equal(reopened.resume.mode, 'picked');
  const next = runList(
    reopened,
    ['New', 'Other', 'Second', 'First'].map((name, i) => item(name, i)),
  );
  const r = await next.job.run(false, 'resume');
  assert.deepEqual(next.calls, ['Second']);
  assert.deepEqual(r.errors, []);
  assert.equal(reopened.chats.length, 2);
  assert.equal((await A.Store.connect(s.root)).resume, null);
});
test('a lost tab resumes the unfinished archived chat and skips the completed inbox chat', async () => {
  const s = await setup();
  const opened = [];
  const run = (store, resume) =>
    new A.Backup(
      store,
      async (op, arg) => {
        if (op === 'list') return { items: [item(arg, 0, arg)], count: 1, archived: arg === 'all' };
        if (op === 'open') {
          opened.push(arg.name);
          if (arg.area === 'archived' && !resume) throw Error('WhatsApp Web closed.');
          return { group: true };
        }
        if (op === 'page') return { data: [msg(opened.at(-1))], atEnd: true };
      },
      noop,
    ).run(false, resume ? 'resume' : null);
  const first = await run(s, false);
  assert.equal(first.causes.tab, 1);
  assert.equal(first.failed, 1);
  const reopened = await A.Store.connect(s.root);
  const second = await run(reopened, true);
  assert.deepEqual(second.errors, []);
  assert.deepEqual(opened, ['all', 'archived', 'archived']);
  assert.equal(reopened.chats[0].archived, true);
});
test('large group resumes at an exact ID, reads new arrivals and merges older messages once', async () => {
  const s = await setup();
  let pages = 0;
  const j = new A.Backup(
    s,
    async (op) => {
      if (op === 'list') return { items: [item('Group')], count: 1 };
      if (op === 'open') return { group: true };
      if (op === 'page') {
        if (pages === 10) {
          const saved = JSON.parse(await read(await s.folder(s.chats[0]), 'messages.json'));
          assert.equal(saved.messages.length, 101);
          assert.equal(saved.checkpoint.frontier.anchors[0], '20');
          queueMicrotask(() => j.stop());
          return new Promise(() => {});
        }
        const end = 120 - pages++ * 10;
        return { data: rows(end - 10, end), height: 1400, pos: end * 10 };
      }
    },
    noop,
  );
  assert.equal((await j.run()).stopped, true);
  const store = await A.Store.connect(s.root);
  let reads = 0,
    jumps = 0;
  const result = await new A.Backup(
    store,
    async (op, arg) => {
      if (op === 'list') return { items: [item('Group')], count: 1 };
      if (op === 'open') return { group: true };
      if (op === 'page') {
        reads++;
        return !arg ? { data: rows(115, 125) } : { data: rows(0, 22), atEnd: true };
      }
      if (op === 'checkpoint') {
        jumps++;
        assert.equal(arg.anchors[0], '20');
        return { data: rows(20, 30), pos: 200 };
      }
    },
    noop,
  ).run(false, 'resume');
  assert.deepEqual(result.errors, []);
  assert.equal(jumps, 1);
  assert.equal(reads, 2);
  const [c] = store.chats;
  assert.equal(c.checkpoint, undefined);
  assert.equal(c.lastWeb, '125');
  assert.equal(c.renderedRows, true);
  assert.deepEqual(
    c.messages.map((m) => m.id),
    rows(0, 125).map((m) => m.id),
  );
  assert.equal(result.added, 25);
});
test('missing checkpoint falls back to overlapping pages and a mismatched open chat is rejected', async () => {
  const s = await setup();
  let name = 'Correct',
    phase = 0,
    pages = 0;
  const run = () => {
    const j = new A.Backup(
      s,
      async (op) => {
        if (op === 'selected') return { name, openChat: true };
        if (op === 'open') return { group: true };
        if (op === 'page') {
          if (!phase && pages === 2) j.stop();
          const n = 20 - pages++ * 10;
          return { data: rows(n, n + 10), atEnd: n === 0 };
        }
        if (op === 'checkpoint') return null;
      },
      noop,
    );
    return j.run(false, phase ? 'resume' : 'current');
  };
  await run();
  await s.load();
  name = 'Wrong';
  phase = 1;
  pages = 0;
  const mismatch = await run();
  assert.match(mismatch.errors[0], /original chat/);
  assert.equal(pages, 0);
  assert.ok(s.resume);
  name = 'Correct';
  const r = await run();
  assert.equal(r.causes.anchor, 1);
  assert.equal(s.chats.length, 1);
  assert.equal(s.chats[0].messages.length, 31);
  assert.equal(s.resume, null);
});
test('interrupted attachment batches resume without downloading successful files twice, including retries', async () => {
  for (const retry of [false, true]) {
    const s = await setup();
    const messages = ['one', 'two', 'three'].map((id) => ({
      ...msg(id),
      kind: 'document',
      name: id + '.txt',
    }));
    if (retry) await s.commit({ ...A.newChat('A', true), messages });
    const reads = [];
    const run = (resume) => {
      const j = new A.Backup(
        s,
        async (op, arg) => {
          if (op === 'list') return { items: [item('A')], count: 1 };
          if (op === 'open') return { group: true };
          if (op === 'page')
            return { data: messages.map((m) => ({ ...m, available: true })), atEnd: true };
          if (op === 'chunk') {
            reads.push(arg.id);
            if (arg.id === 'two' && !resume) {
              queueMicrotask(() => j.stop());
              return new Promise(() => {});
            }
            return packet(arg.id);
          }
        },
        noop,
      );
      return j.run(false, resume ? 'resume' : retry ? 'retry' : null);
    };
    await run(false);
    await s.load();
    assert.ok(s.resume);
    assert.equal(s.chats[0].messages[0].files.length, 1);
    const report = await run(true);
    assert.deepEqual(report.errors, []);
    assert.deepEqual(reads, ['one', 'two', 'two', 'three']);
    assert.equal((await s.verify()).verified, 3);
    assert.equal(s.resume, null);
  }
});
test('broken optional checkpoints leave transcripts readable and do not run a broader backup', async () => {
  const s = await setup();
  await runList(s, [item('A')]).job.run();
  await A.storeIO.write(s.root, 'resume.json', { active: true, mode: 'picked', items: null });
  await s.load();
  assert.equal(s.chats.length, 1);
  assert.equal(s.resume, null);
  assert.match(s.notes[0], /Invalid resume/);
  const { job, calls } = runList(s, [item('A')]);
  await assert.rejects(job.run(false, 'resume'), /No interrupted backup/);
  assert.deepEqual(calls, []);
});
