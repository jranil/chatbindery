const $ = (s) => document.querySelector(s);
const names = ['Ada', 'Design group', 'Case files', 'Archived chat'];
const recovery = location.search === '?recovery';
const attachments = location.search === '?media';
// Simulate a background tab while keeping the panel usable.
let hidden = false;
const nativeHidden = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden').get;
Object.defineProperty(document, 'hidden', { get: () => hidden || nativeHidden.call(document) });
$('#switch').onclick = () => {
  hidden = !hidden;
  $('#switch').textContent = hidden ? 'Show WhatsApp' : 'Hide WhatsApp';
  document.dispatchEvent(new Event('visibilitychange'));
};
if (recovery) names.push('Fourth chat', 'Studio | گزارش‌های گروه', 'Community news', 'Last chat');
let openedAnnouncement = false;
const media = URL.createObjectURL(new Blob(['hello'], { type: 'text/plain' }));
const video = URL.createObjectURL(new Blob([new Uint8Array(900000)], { type: 'video/mp4' }));
let active = -1,
  archive = false,
  rev = false,
  move = false;
const p = $('#pane-side');
function list() {
  const group = archive ? [3] : recovery ? [0, 1, 2, 4, 5, 6, 7] : [0, 1, 2];
  p.innerHTML =
    '<div role="grid" aria-rowcount="' +
    group.length +
    '" style="height:' +
    group.length * 74 +
    'px"></div>';
  function draw() {
    const start = Math.floor(p.scrollTop / 74);
    const grid = p.firstElementChild;
    grid.replaceChildren();
    for (let i = start; i < Math.min(group.length, start + 2); i++) {
      const n = group[i];
      const row = document.createElement('div');
      row.setAttribute('role', 'row');
      row.dataset.testid = 'list-item-' + i;
      if (n === 6) row.dataset.id = 'sidebar-not-a-message';
      row.style = 'position:absolute;width:100%;top:' + i * 74 + 'px';
      row.innerHTML =
        '<div data-chatlist-index="' +
        i +
        '" aria-selected="' +
        (active === n) +
        '"><div data-testid="cell-frame-title"><span title="' +
        names[n] +
        '">' +
        names[n] +
        '</span></div>' +
        (n === 1 ? '<div data-testid="cell-frame-secondary"><span>: </span>group</div>' : '') +
        (n === 6 ? '<div title="Community announcements · Studio"></div>' : '') +
        (n === 2
          ? '<div data-testid="cell-frame-secondary"><span title="Announcements">Announcements</span></div>'
          : '') +
        '</div>';
      row.onmousedown = () => {
        if (n === 6) openedAnnouncement = true;
        active = n;
        show(n);
        draw();
      };
      grid.append(row);
    }
  }
  p.onscroll = draw;
  draw();
}
$('#archived').onclick = () => {
  archive = !archive;
  const b = $('#archived');
  b.textContent = archive ? 'Back' : 'Archived';
  b.setAttribute('aria-label', b.textContent);
  list();
};
function show(n) {
  const entries = [
    [1, 'Original sample'],
    [2, 'Needle in the archive'],
    [3, 'Meeting<br>tomorrow'],
    [4, 'Thanks'],
  ];
  if (n === 0 && rev) {
    entries.shift();
    // The last saved message is present before WhatsApp paints the new one.
    const late = document.createElement('div');
    late.dataset.id = 'ABC05';
    late.dataset.testid = 'conv-msg-05';
    late.innerHTML =
      '<div data-testid="msg-container"><div data-pre-plain-text="[12:05, 11/27/2026] Ada: "><span data-testid="selectable-text">New update</span></div></div>';
    setTimeout(() => {
      if (active === 0 && !$('[data-id=ABC05]'))
        $('[data-testid=conversation-panel-messages]').append(late);
    }, 1000);
  }
  if (n === 1)
    entries.push(
      [5, '', '<div data-testid="ptt_audio_body">Voice</div>'],
      [6, '', '<div data-testid="document-thumb"><span>old.pdf</span></div>'],
    );
  if (n === 2)
    entries.push(
      [5, '', '<a download="example.txt" href="' + media + '">Text</a>'],
      [6, '', '<video preload="none" src="' + video + '"></video>'],
    );
  if (attachments && n === 0)
    entries.push(
      [
        5,
        '',
        '<div data-testid="ptt_audio_body"><button data-fetch="voice"><span data-icon="download">↓</span></button></div>',
      ],
      [
        6,
        '',
        '<div data-testid="audio-message"><button data-fetch="audio" aria-label="دانلود">↓</button></div>',
      ],
      [
        7,
        '',
        '<div data-testid="video-thumb"><button data-fetch="video" data-testid="media-state-download">↓</button></div>',
      ],
      [
        8,
        '',
        '<div data-testid="document-thumb"><span title="report.pdf">report.pdf</span><button data-fetch="pdf" aria-label="Download">↓</button></div>',
      ],
      [
        9,
        '',
        '<div data-testid="document-thumb"><span title="notes.txt">notes.txt</span><button data-fetch="menu" data-icon="down-context">Options</button></div>',
      ],
      [
        10,
        '',
        '<div data-testid="view-once"><button data-fetch="forbidden" aria-label="Download">↓</button></div>',
      ],
      [
        11,
        'Ordinary message',
        '<div data-testid="quoted"><button data-fetch="forbidden" aria-label="Download">↓</button></div>',
      ],
    );
  const title = move ? 'Changed title' : names[n];
  move = false;
  $('#main').innerHTML =
    '<header><span data-testid="conversation-info-header-chat-title">' +
    title +
    '</span></header><div data-testid="conversation-panel-messages"><div>See older messages on your phone</div><span>Today</span>' +
    entries
      .map(
        ([id, msg, extra]) =>
          '<div data-id="ABC' +
          n +
          id +
          '" data-testid="conv-msg-' +
          n +
          id +
          '"><div data-testid="msg-container">' +
          (n === 1 ? '<span data-testid="author">Jo</span>' : '') +
          (msg
            ? '<div data-pre-plain-text="[12:0' +
              id +
              ', 11/27/2026] Jo: "><span data-testid="selectable-text">' +
              msg +
              '</span></div>' +
              (extra || '')
            : extra) +
          '<span data-testid="msg-meta">12:0' +
          id +
          '</span></div></div>',
      )
      .join('') +
    '</div>';
  if (attachments)
    for (const button of document.querySelectorAll('[data-fetch]')) {
      button.onclick = () => {
        const kind = button.dataset.fetch;
        if (kind === 'forbidden') throw Error('Invalid download');
        console.log('download:' + kind);
        if (kind === 'menu') {
          const item = document.createElement('button');
          item.setAttribute('role', 'menuitem');
          item.textContent = 'Download';
          item.onclick = () => {
            button.outerHTML = '<a href="' + media + '" download="notes.txt">Save</a>';
            item.remove();
          };
          document.body.append(item);
          return;
        }
        setTimeout(() => {
          if (kind === 'pdf') {
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob(['%PDF-1.5 document'], { type: 'application/pdf' }));
            a.hidden = true;
            a.download = 'report.pdf';
            document.body.append(a);
            a.click();
            URL.revokeObjectURL(a.href);
            a.remove();
            return;
          }
          if (kind === 'video') {
            const player = document.createElement('div');
            player.innerHTML =
              '<button data-icon="video-play">Play</button><button data-icon="down-context">Options</button>';
            player.firstChild.onclick = () => {
              throw Error('Unexpected playback');
            };
            player.lastChild.onclick = () => {
              const action = document.createElement('button');
              action.setAttribute('role', 'menuitem');
              action.textContent = 'Download';
              action.onclick = () => {
                player.outerHTML = '<video preload="none" src="' + video + '"></video>';
                action.remove();
              };
              document.body.append(action);
            };
            button.replaceWith(player);
            return;
          }
          const el = document.createElement('audio');
          el.preload = 'none';
          const url = URL.createObjectURL(
            new Blob([kind + ' bytes'], {
              type: kind === 'voice' ? 'audio/ogg; codecs=opus' : 'audio/mpeg',
            }),
          );
          el.innerHTML = '<source src="' + url + '">';
          button.replaceWith(el);
        }, 200);
      };
    }
  $('#main header span').onclick = () => {
    const drawer = document.createElement('aside');
    drawer.dataset.testid = 'drawer-right';
    drawer.innerHTML =
      '<header>Contact info</header><button aria-label="Close">×</button>' +
      '<div data-testid="about"><span dir="ltr">+1 202 555 0199</span></div>' +
      '<span data-testid="contact-info-phone" dir="ltr">+۱ ۲۰۲ ۵۵۵ ۰۱۰' +
      n +
      '</span>';
    drawer.querySelector('button').onclick = () => drawer.remove();
    document.body.append(drawer);
  };
  if (recovery)
    $('[data-testid=conversation-panel-messages]').insertAdjacentHTML(
      'afterbegin',
      '<div data-id="placeholder" data-testid="conv-msg-empty" style="position:absolute;top:-2000px"></div>',
    );
}
list();
$('#change').onclick = () => {
  rev = true;
  $('#out').textContent = 'Updated the synthetic list';
  if (active >= 0) show(active);
};
$('#shift').onclick = () => {
  move = true;
  $('#out').textContent = 'Next selected chat will show a different title';
};
window.resetReader = () =>
  new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/extension/reader.js';
    s.onload = resolve;
    s.onerror = reject;
    document.body.append(s);
  });
async function root() {
  const folder = await navigator.storage.getDirectory();
  return folder
    .getDirectoryHandle('ChatBindery Archive')
    .catch(() => folder.getDirectoryHandle('Dayfile Archive'));
}
const get = async (dir, path) => {
  const bits = path.split('/');
  const name = bits.pop();
  for (const part of bits) dir = await dir.getDirectoryHandle(part);
  return (await dir.getFileHandle(name)).getFile();
};
$('#check').onclick = async () => {
  try {
    const dir = await root();
    const json = async (path) => JSON.parse(await (await get(dir, path)).text());
    const meta = await json('index.json'),
      run = await json('last-run.json');
    const contacts = await json('contacts.json');
    const ada = contacts.find((p) => p.name === 'Ada');
    const logs = [JSON.stringify(meta.totals), 'Ada · ' + ada?.phone, ...run.errors];
    let files = 0;
    for (const chat of meta.chats) {
      const c = await json(chat.dir + '/messages.json');
      const html = await (await get(dir, chat.dir + '/index.html')).text();
      logs.push(chat.name + ' · ' + c.messages.length + ' · ' + c.coverage);
      if (!html.includes('Original sample')) throw Error('Lost original · ' + chat.name);
      if (c.name === 'Ada' && rev && !move && !run.errors.length && !html.includes('New update'))
        throw Error('Missing update');
      for (const m of c.messages)
        for (const f of m.files || []) {
          const binary = await get(dir, chat.dir + '/files/' + f.path);
          if (f.name === 'example.txt' && (await binary.text()) !== 'hello') throw Error('Wrong file');
          if (binary.size !== f.size) throw Error('Truncated');
          files++;
        }
    }
    const t = meta.totals;
    const ok =
      ada?.phone === '+12025550100' &&
      !$('aside') &&
      !run.stopped &&
      !run.errors.length &&
      run.saved === t.chats &&
      t.chats === (recovery ? 7 : 4) &&
      (!recovery ||
        (!openedAnnouncement &&
          run.announcements.length === 1 &&
          meta.chats.some((c) => c.name === names[5] && !/[\p{Cf}|]/u.test(c.dir)))) &&
      t.groups === 1 &&
      t.messages === (rev ? 21 : 20) + (recovery ? 12 : 0) &&
      files === 2 &&
      t.bytes === 900005 &&
      t.warnings === 2;
    $('#out').textContent = (ok ? 'PASS' : 'FAIL') + ' · ' + logs.join('\n');
  } catch (e) {
    $('#out').textContent = e.message;
  }
};
$('#html').onclick = async () => {
  const file = await get(await root(), 'index.html');
  const el = document.createElement('iframe');
  el.srcdoc = await file.text();
  el.title = 'Offline index';
  document.querySelector('section').replaceChildren(el);
};
