// Reload the side panel mid-group. WhatsApp-style placeholders stay in the
// scroll container while only the viewport and a small buffer contain text.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const path = require('node:path');

async function history(length) {
  const pane = document.querySelector('[data-testid=conversation-panel-messages]');
  pane.replaceChildren();
  pane.style.overflowAnchor = 'none';
  for (let i = 0; i < length; i++) {
    const row = document.createElement('div');
    row.dataset.testid = 'conv-msg-' + i;
    row.dataset.id = 'history-' + i;
    row.style.cssText = 'height:86px;padding:0;margin:0;overflow:hidden';
    pane.append(row);
  }
  const render = () => {
    const start = Math.floor(pane.scrollTop / 86) - 1;
    [...pane.children].forEach((row, i) => {
      if (i < start || i > start + 6) row.replaceChildren();
      else if (!row.firstChild)
        row.innerHTML =
          '<div data-testid="msg-container"><span data-testid="author">Sam</span>' +
          '<div data-pre-plain-text="[15:30, 11/27/2026] Sam: ">' +
          '<span data-testid="selectable-text">Message ' +
          i +
          '</span></div></div>';
    });
    window.positions.push(pane.scrollTop);
  };
  window.positions = [];
  pane.scrollTop = pane.scrollHeight;
  pane.onscroll = render;
  render();
}
async function transcript() {
  const root = await (
    await navigator.storage.getDirectory()
  ).getDirectoryHandle('ChatBindery Archive');
  const groups = await root.getDirectoryHandle('Groups');
  const dir = (await groups.values().next()).value;
  return JSON.parse(await (await (await dir.getFileHandle('messages.json')).getFile()).text());
}

(async () => {
  const server = spawn(process.execPath, ['tools/serve.cjs', '41813', '--tests'], {
    cwd: path.join(__dirname, '..'),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let browser;
  try {
    assert.match(String((await once(server.stdout, 'data'))[0]), /Listening on/);
    browser = await chromium.launch({ channel: 'chrome', headless: true });
    const page = await browser.newPage({ viewport: { width: 1060, height: 830 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:41813/tests/folder.html');
    const panel = page.frameLocator('iframe');
    const click = (name) =>
      panel.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
    await click('Choose folder');
    await page.getByRole('row', { name: /Design group/ }).click();
    await page.evaluate(history, 46);
    await click('Back up open chat');
    await panel
      .locator('#step')
      .filter({ hasText: /page 11$/ })
      .waitFor({ timeout: 18000 });
    const saved = await page.evaluate(transcript);
    assert.ok(saved.checkpoint?.frontier?.anchors?.length);
    assert.ok(saved.messages.length >= 15 && saved.messages.length < 46);
    // Destroy the original JS execution context. The new reader must reconnect
    // from disk and recheck messages that arrived during the interruption.
    await page.locator('iframe').evaluate((frame) => {
      frame.src = 'about:blank';
    });
    await page.waitForFunction(
      () => document.querySelector('iframe').contentWindow.location.href === 'about:blank',
    );
    await page.evaluate(history, 49);
    await page.locator('iframe').evaluate((frame) => {
      frame.src = '/extension/panel.html';
    });
    await click('Resume backup');
    await panel.locator('#last').filter({ hasText: '1 saved' }).waitFor({ timeout: 26000 });
    const chat = await page.evaluate(transcript);
    assert.deepEqual(errors, []);
    assert.equal(chat.checkpoint, undefined);
    assert.equal(chat.lastWeb, 'history-48');
    assert.equal(chat.renderedRows, true);
    assert.deepEqual(
      chat.messages.map((m) => m.id),
      Array.from({ length: 49 }, (_, i) => 'history-' + i),
    );
    const jump = await page.evaluate(() =>
      Math.max(...positions.slice(1).map((n, i) => positions[i] - n)),
    );
    assert.ok(jump > 850, 'Expected a jump past completed pages, saw ' + jump);
    assert.equal(await panel.locator('#resume').isVisible(), false);
    await click('Check files');
    await panel.locator('#verified').waitFor();
    assert.ok(await panel.locator('body').evaluate((el) => el.scrollWidth <= el.clientWidth));
    console.log(
      'PASS · Reopened panel, resumed from ' +
        saved.messages.length +
        ' saved messages, captured 49 in order, including three new arrivals.',
    );
  } finally {
    await browser?.close();
    server.kill();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
