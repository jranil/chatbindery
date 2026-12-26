// Real Chrome, synthetic WhatsApp album. No network media or personal messages.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');
const { chromium } = require('playwright');

async function renderAlbums() {
  const pane = document.querySelector('[data-testid=conversation-panel-messages]');
  pane.replaceChildren();
  const image = async (n) => {
    const c = document.createElement('canvas');
    c.width = 70 + n;
    c.height = 60;
    c.getContext('2d').fillRect(0, 0, n, 10);
    return new Promise((resolve) => c.toBlob(resolve));
  };
  const photos = await Promise.all(Array.from({ length: 12 }, (_, n) => image(n)));
  const preview = (i) => URL.createObjectURL(photos[i]);
  const trigger = (i) => {
    console.log('download:' + i);
    const a = document.createElement('a');
    a.download = 'WhatsApp Image 2026-12-22 at 12.00.00.png';
    a.href = preview(i);
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const open = (start, offset, total) => {
    const modal = document.createElement('div');
    modal.dataset.testid = 'media-viewer-modal';
    document.body.append(modal);
    const render = (i) => {
      if (i >= total) throw Error('Navigated outside the album');
      modal.innerHTML =
        '<button aria-label="Menu" aria-haspopup="menu">Menu</button>' +
        '<button aria-label="Close">Close</button><button aria-label="Next">Next</button>' +
        '<div data-testid="media-image"><img src="' +
        preview(offset + i) +
        '"></div>' +
        '<span data-testid="media-caption">' +
        (i ? i + 1 + ' of ' + total : 'Group photo') +
        '</span>';
      const [menu, close, next] = modal.querySelectorAll('button');
      close.onclick = () => modal.remove();
      next.onclick = () => setTimeout(() => render(i + 1), 80);
      menu.onclick = () => {
        const item = document.createElement('button');
        item.role = 'menuitem';
        item.textContent = 'Download';
        item.onclick = () => {
          item.remove();
          trigger(offset + i);
        };
        document.body.append(item);
      };
    };
    render(start);
  };
  for (const [id, offset, count] of [
    ['four', 0, 4],
    ['more', 4, 6],
  ]) {
    const row = document.createElement('div');
    row.dataset.id = id;
    pane.append(row);
    row.innerHTML =
      '<div data-testid="msg-container"><div data-testid="media-album">' +
      '<div data-testid="quoted"><div data-testid="media-album-grid-cell"><button>Ignore</button></div></div>' +
      '<div data-testid="album-caption selectable-text">Group photo</div>' +
      '<span data-testid="msg-meta">12:00</span></div></div>';
    row.querySelector('button').onclick = () => {
      throw Error('Opened a quote');
    };
    const grid = row.querySelector('[data-testid=media-album]');
    for (let i = 0; i < 4; i++) {
      const cell = document.createElement('div');
      cell.dataset.testid = 'media-album-grid-cell';
      cell.innerHTML =
        '<div data-testid="image-thumb" role="button" aria-label="Open picture">' +
        '<div data-testid="media-url-provider"><img src="' +
        preview(offset + i) +
        '"><img src="' +
        preview(offset + i) +
        '"></div>' +
        (i === 3 && count > 4 ? '<span>+3</span>' : '') +
        '</div>';
      cell.firstChild.onclick = () => open(i, offset, count);
      grid.append(cell);
    }
  }
  const extra = document.createElement('div');
  extra.dataset.id = 'previews';
  extra.innerHTML =
    '<div data-testid="msg-container"><div data-testid="media-album">' +
    [10, 11]
      .map(
        (i) =>
          '<div data-testid="media-album-grid-cell"><div data-testid="image-thumb"><img src="' +
          preview(i) +
          '"></div></div>',
      )
      .join('') +
    '</div></div>';
  pane.append(extra);
  const direct = document.createElement('div');
  direct.dataset.id = 'buttons';
  direct.innerHTML =
    '<div data-testid="msg-container">' +
    '<div data-testid="media-album-grid-cell"><button aria-label="Download">Save</button></div>' +
    '<div data-testid="media-album-grid-cell"><button aria-label="Download">Load</button></div></div>';
  const [save, load] = direct.querySelectorAll('button');
  save.onclick = () => trigger(0);
  load.onclick = () => {
    const thumb = document.createElement('div');
    thumb.dataset.testid = 'image-thumb';
    thumb.role = 'button';
    thumb.innerHTML = '<img src="' + preview(1) + '">';
    thumb.onclick = () => open(1, 0, 2);
    load.replaceWith(thumb);
  };
  pane.append(direct);
  await Promise.all([...pane.querySelectorAll('img')].map((i) => i.decode()));
}

async function run() {
  const server = spawn(process.execPath, ['tools/serve.cjs', '41815', '--tests'], {
    cwd: path.join(__dirname, '..'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser;
  try {
    await Promise.race([once(server.stdout, 'data'), once(server, 'exit')]);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ acceptDownloads: false });
    const clicks = [],
      errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('download', () => errors.push('Leaked a browser download'));
    page.on('console', (m) => {
      if (m.text().startsWith('download:')) clicks.push(Number(m.text().slice(9)));
    });
    await page.goto('http://127.0.0.1:41815/tests/folder.html?media');
    const panel = page.frameLocator('iframe[title=ChatBindery]');
    const button = (name) => panel.getByRole('button', { name, exact: true });
    await button('Choose folder').click();
    await page.getByRole('row', { name: 'Ada', exact: true }).click();
    await page.evaluate(renderAlbums);
    const backup = async () => {
      await button('Back up open chat').click();
      await button('Back up open chat').waitFor({ state: 'visible', timeout: 35000 });
      assert.deepEqual(errors, []);
      assert.equal(await page.getByTestId('media-viewer-modal').count(), 0);
      return page.evaluate(async () => {
        const dir = await root();
        const text = async (p) => (await get(dir, p)).text();
        const base = JSON.parse(await text('index.json')).chats[0].dir + '/';
        const html = await text(base + 'index.html');
        const rows = JSON.parse(await text(base + 'messages.json')).messages;
        const data = [];
        for (const row of rows) {
          const widths = [];
          for (const file of row.files || []) {
            if (!html.includes('files/' + encodeURIComponent(file.path)))
              throw Error('Missing HTML link');
            const image = await createImageBitmap(await get(dir, base + 'files/' + file.path));
            widths.push(image.width);
            image.close();
          }
          data.push([row.id, row.body, widths, row.files?.filter((f) => f.preview).length]);
        }
        return data;
      });
    };
    const expected = [
      ['four', 'Group photo', [70, 71, 72, 73], 0],
      ['more', 'Group photo', [74, 75, 76, 77, 78, 79], 0],
      ['previews', '', [80, 81], 2],
      ['buttons', '', [70, 71], 0],
    ];
    assert.deepEqual(await backup(), expected);
    assert.deepEqual(await backup(), expected);
    assert.deepEqual(clicks, [...Array.from({ length: 10 }, (_, i) => i), 0, 1]);
    // An unrelated viewer is never used or dismissed. Stop closes our own
    // viewer even when a fresh menu is still waiting for a Download command.
    await page.evaluate(async () => {
      await resetReader();
      const call = window.DayfileReader;
      await call('open', await call('selected'));
      const other = document.createElement('div');
      other.dataset.testid = 'media-viewer-modal';
      other.innerHTML = '<button aria-label="Close">Close</button>';
      other.firstChild.onclick = () => {
        throw Error('Closed a user viewer');
      };
      document.body.append(other);
      const item = { id: 'four', albumIndex: 0 };
      const ready = await call('download', item);
      if (!ready?.preview || !other.isConnected) throw Error('Used the wrong viewer');
      other.remove();
      const cell = document.querySelector('[data-id=four] [data-testid=image-thumb]');
      const open = cell.onclick;
      cell.onclick = () => {
        open();
        const menu = document.querySelector('[data-testid=media-viewer-modal] button');
        menu.onclick = () => setTimeout(() => call('stop'), 20);
      };
      await call('download', item).then(
        () => {
          throw Error('Should have stopped');
        },
        (e) => {
          if (e.message !== 'Stopped') throw e;
        },
      );
      await call('end');
    });
    assert.equal(await page.getByTestId('media-viewer-modal').count(), 0);
    assert.deepEqual(errors, []);
    console.log(
      'PASS · Multi-layer album, overflow, previews, ordered HTML and JSON, repeat update',
    );
  } finally {
    await browser?.close();
    server.kill();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
