// Render the actual extension library with fictional messages using Chrome's headless screenshot mode.
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const output = path.join(root, 'store');
const work = path.join(root, 'dist', 'preview');
const chrome = process.env.CHROME || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
fs.mkdirSync(output, { recursive: true });
fs.mkdirSync(work, { recursive: true });
const panel = fs
  .readFileSync(path.join(root, 'extension', 'panel.html'), 'utf8')
  .replace(
    '<head>',
    '<head><base href="' + pathToFileURL(path.join(root, 'extension') + path.sep).href + '">',
  )
  .replace(
    '<script defer src="panel.js">',
    '<script defer src="../tests/demo.js"></script><script defer src="panel.js">',
  );
fs.writeFileSync(path.join(work, 'preview.html'), panel);
fs.writeFileSync(
  path.join(work, 'tile.html'),
  `<!doctype html><meta charset="utf-8"><title>ChatBindery</title>
<style>*{box-sizing:border-box}body{margin:0;width:440px;height:280px;display:grid;place-content:center;justify-items:center;background:#f1f7ee;color:#073e34;font:20px "Segoe UI",system-ui}img{width:86px;margin-bottom:10px}b{font-size:42px;letter-spacing:-1.8px}span{margin-top:3px;letter-spacing:.2px;color:#27594d}</style>
<img src="../../extension/icon128.png" alt=""><b>ChatBindery</b><span>Offline Chat Backup</span>`,
);
function render(name, page, suffix, width, height) {
  const dest = path.join(output, name + '.png');
  const url = pathToFileURL(path.join(work, page + '.html')).href + suffix;
  execFileSync(
    chrome,
    [
      '--headless',
      '--no-first-run',
      '--no-default-browser-check',
      '--user-data-dir=' + path.join(work, 'profile'),
      '--disable-background-networking',
      '--hide-scrollbars',
      '--disable-gpu',
      '--run-all-compositor-stages-before-draw',
      '--force-device-scale-factor=1',
      '--window-size=' + width + ',' + height,
      '--virtual-time-budget=2500',
      '--screenshot=' + dest,
      url,
    ],
    { windowsHide: true, timeout: 45000, stdio: 'pipe' },
  );
  const image = fs.readFileSync(dest);
  if (image.readUInt32BE(16) !== width || image.readUInt32BE(20) !== height)
    throw Error('Unexpected size ' + dest);
  console.log(name, width, height, image.length);
}
render('library', 'preview', '#reader', 1280, 800);
render('search', 'preview', '?search#reader', 1280, 800);
render('tile', 'tile', '', 440, 280);
