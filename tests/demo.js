// Synthetic archive for store images. Never packaged with the extension.
(() => {
  const A = Archive;
  const handle = { name: 'ChatBindery Archive', queryPermission: async () => 'granted' };
  const store = new A.Store(handle);
  const seeds = [
    ['Studio team', true, 128, 9, '2026-12-15T16:42', 'The winter proofs are ready for Friday.'],
    ['Maya Chen', false, 67, 4, '2026-12-15T15:08', 'I left both print samples at the studio.'],
    ['Weekend rides', true, 94, 7, '2026-12-14T19:30', 'Meet at the north gate at nine?'],
    [
      'Sam Rivera',
      false,
      36,
      0,
      '2026-12-14T09:15',
      'Could we use the blue cover for the winter issue?',
    ],
    ['گروه کتاب', true, 58, 2, '2026-12-13T18:12', 'جلسه بعدی پنجشنبه است.'],
    ['Lena Novak', false, 21, 1, '2026-12-12T11:20', 'The winter fair opens on Saturday.'],
    ['Garden club', true, 132, 13, '2026-12-11T12:05', 'Seed swap next weekend.'],
    ['Diego Silva', false, 45, 2, '2026-12-10T19:37', 'I can bring the prints tomorrow.'],
    ['Book exchange', true, 22, 1, '2026-12-09T20:17', 'What are you reading this winter?'],
  ];
  store.chats = seeds.map(([name, group, n, files, at, text], idx) => {
    const c = A.newChat(name, group);
    c.messages = Array.from({ length: n }, (_, i) => ({
      id: 'sample-' + idx + '-' + i,
      at: i === n - 1 ? at : '2026-10-01T09:00',
      body: i === n - 1 ? text : 'Thank you',
      mine: false,
      sender: group ? (idx === 4 ? 'سارا' : 'Alex Park') : name,
      files:
        i < files ? [{ name: 'Proof ' + i + '.pdf', path: 'proof-' + i + '.pdf', size: 246812 }] : [],
    }));
    return c;
  });
  A.remember = async () => handle;
  A.Store.connect = async () => store;
  document.addEventListener('DOMContentLoaded', () => {
    if (location.search === '?search') {
      const q = document.querySelector('#query');
      q.value = 'winter';
      q.dispatchEvent(new Event('input'));
    }
  });
})();
