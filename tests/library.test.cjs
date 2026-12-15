const { test } = require('node:test');
const assert = require('node:assert/strict');
for (const lib of ['format', 'model', 'library', 'html']) require('../extension/' + lib + '.js');
const A = globalThis.Archive;
function sample() {
  const a = A.newChat('Maya');
  const b = A.newChat('Books', true);
  a.messages = [
    { id: 'a', body: 'winter', mine: true, at: '2026-04-17T12:41' },
    { id: 'b', body: 'winter آخر', sender: 'Maya', at: '2026-12-15T16:01' },
  ];
  b.messages = [
    { id: 'c', body: 'winter in a group', at: '2026-11-23T02:31', sender: 'نرگس' },
    { id: 'd', body: 'winter without a date', at: 'Sunday', sender: 'نرگس' },
  ];
  b.updated = '2027-01-01T00:00:00.000Z';
  return [b, a];
}
test('global sorting uses message time, not save time, with unknown dates last', () => {
  const chats = sample();
  assert.deepEqual(
    A.libraryRows(chats).map((r) => r.name),
    ['Maya', 'Books'],
  );
  assert.deepEqual(
    A.libraryRows(chats, { order: 'az' }).map((r) => r.name),
    ['Books', 'Maya'],
  );
  for (const [order, ids] of [
    ['new', 'bcad'],
    ['old', 'acbd'],
  ]) {
    assert.equal(
      A.libraryRows(chats, { query: 'winter', order })
        .map((r) => r.m.id)
        .join(''),
      ids,
    );
  }
  const [first] = A.libraryRows(chats, { thread: chats[1].key });
  assert.equal(first.i, 1);
  assert.equal(chats[1].messages[0].id, 'a');
  assert.equal(A.displayDate(first.at), '2026-12-15 16:01');
  assert.equal(A.displayDate(first.at, 'ydm'), '2026-12-15 16:01');
  assert.equal(A.displayDate('Sunday'), '');
});
test('same-minute attachments and gaps retain index references when sorted', () => {
  const [, c] = sample();
  for (const m of c.messages) {
    m.at = '2026-10-08T07:00';
    m.files = [{ name: 'missing', missing: true }];
  }
  for (const tab of ['issues', 'files']) {
    assert.deepEqual(
      A.libraryRows([c], { tab }).map((r) => r.i),
      [1, 0],
    );
    assert.deepEqual(
      A.libraryRows([c], { tab, order: 'old' }).map((r) => r.i),
      [0, 1],
    );
  }
});
test('UTF-8 CSV has a BOM, quotes, line breaks, paths and safe spreadsheet cells', async () => {
  const [, c] = sample();
  c.name = '=SUM(A1:A3)';
  c.messages[1].body = 'علی, "نقل"\n🌷';
  c.messages[1].sender = ' \t+12345678';
  c.messages[1].files = [{ path: 'test.jpg', name: 'media.jpg' }];
  c.messages[0].body = '\u200f @test';
  const file = A.csvFile(A.libraryRows([c], { messagesOnly: true }), 'messages');
  assert.equal(file.type, 'text/csv;charset=utf-8');
  assert.deepEqual([...new Uint8Array(await file.slice(0, 3).arrayBuffer())], [239, 187, 191]);
  const csv = await file.text();
  assert.ok(csv.includes('"علی, ""نقل""\n🌷"'));
  assert.ok(csv.includes('"\u0027=SUM(A1:A3)"'));
  assert.ok(csv.includes('"\u0027 \t+12345678"'));
  assert.ok(csv.includes('"\u0027\u200f @test"'));
  assert.ok(csv.includes('/files/test.jpg'));
  assert.ok(csv.endsWith('\r\n'));
  assert.ok(csv.indexOf('2026-12-15') < csv.indexOf('2026-04-17'));
});
test('contacts export excludes self and group titles, numeric labels populate Phone', async () => {
  const chats = sample();
  chats[0].messages.push({ id: 'e', sender: '+۹۸۱۲۳۴۵۶۷۸', body: 'سلام', at: '2026-12-15T17:00' });
  chats[0].messages.push({ id: 'f', sender: 'You', mine: true, body: 'hello', at: '2026-12-15T17:01' });
  const rows = A.contacts(chats);
  assert.deepEqual(
    rows.map((x) => x.name),
    ['+۹۸۱۲۳۴۵۶۷۸', 'Maya', 'نرگس'],
  );
  assert.equal(rows[0].phone, '+9812345678');
  assert.equal(rows[1].phone, '');
  const csv = await A.csvFile(rows, 'contacts').text();
  assert.ok(csv.includes('"\u0027+9812345678"'));
  assert.ok(csv.includes('"نرگس"'));
  assert.equal(A.libraryRows(chats, { tab: 'contacts', query: 'نرگس' }).length, 1);
});
test('HTML orders transcripts and conversations newest first, preserving source anchors', () => {
  const chats = sample();
  const index = A.indexHTML(chats);
  const transcript = A.chatHTML(chats[1]);
  assert.ok(index.indexOf('>Maya</b>') < index.indexOf('>Books</b>'));
  assert.ok(transcript.indexOf('id="m1"') < transcript.indexOf('id="m0"'));
  assert.match(index, /Newest first/);
  assert.match(transcript, /2026-12-15 16:01/);
  assert.doesNotMatch(A.chatHTML(chats[1], 'ydm'), /2026-15-12/);
  assert.match(transcript, /Oldest first/);
});
test('export only messages matching the current search, even when a title matches', () => {
  const chats = sample();
  const query = 'Books';
  assert.equal(A.libraryRows(chats, { query })[0].type, 'chat');
  assert.equal(A.libraryRows(chats, { query, messagesOnly: true }).length, 0);
  chats[0].messages[1].body = 'Bring the books';
  const matches = A.libraryRows(chats, { query, messagesOnly: true });
  assert.deepEqual(
    matches.map((r) => r.m.id),
    ['d'],
  );
  assert.equal(A.libraryRows(chats, { thread: chats[0].key, messagesOnly: true }).length, 2);
});
test('CSV export covers all matches beyond the first panel page', async () => {
  const c = A.newChat('Many messages');
  c.messages = Array.from({ length: 145 }, (_, i) => ({
    id: String(i),
    body: 'Archive row ' + i,
    at: '2026-12-15T09:30',
  }));
  const rows = A.libraryRows([c], { query: 'Archive row', messagesOnly: true });
  const csv = await A.csvFile(rows, 'messages').text();
  assert.equal(csv.split('\r\n').length - 2, 145);
  assert.ok(csv.indexOf('Archive row 144') < csv.indexOf('Archive row 0'));
});

test('contacts with the same display name retain separate numbers and can be searched in Persian', async () => {
  const [, a] = sample();
  a.phone = '+1 (202) 555-0100';
  const b = { ...a, key: 'other', phone: '+1 202 555 0101' };
  const chats = [a, b];
  const rows = A.libraryRows(chats, { tab: 'contacts', query: '۲۰۲ ۵۵۵' });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((p) => p.phone).sort(), ['+12025550100', '+12025550101']);
  const filtered = A.libraryRows(chats, { tab: 'contacts', query: '555-0101' });
  assert.equal(filtered.length, 1);
  assert.match(await A.csvFile(filtered, 'contacts').text(), /Maya".*'\+12025550101/);
  assert.equal(A.phoneNumber('tel:5550012345'), '');
  assert.equal(A.phoneNumber('Call +1 202 555 0100'), '');
});
