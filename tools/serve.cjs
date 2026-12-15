// Development only. Expose the packaged files and the synthetic browser test on loopback.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const mime = {
  '.js': 'text/javascript',
  '.html': 'text/html',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
const base = path.resolve(__dirname, '..');
const port = Number(process.argv[2] || 41761);
const tests = process.argv.includes('--tests');
const server = http.createServer((req, res) => {
  function reject() {
    res.writeHead(404);
    res.end();
  }
  const match = /^\/(extension|tests)\/([\w.-]+)$/.exec(req.url.split('?')[0]);
  if (!match || (match[1] === 'tests' && !tests) || req.headers.host !== '127.0.0.1:' + port)
    return reject();
  const name = path.join(base, match[1], match[2]);
  const type = mime[path.extname(name)];
  if (!type || !fs.existsSync(name)) return reject();
  res.writeHead(200, {
    'Content-Type': type,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  let body = fs.readFileSync(name);
  if (tests && match[1] === 'extension' && match[2] === 'panel.html')
    body = body.toString().replace('<head>', '<head><script src="/tests/side-adapter.js"></script>');
  res.end(body);
});
server.listen(port, '127.0.0.1', () =>
  console.log(
    'Listening on http://127.0.0.1:' +
      port +
      (tests ? '/tests/folder.html?recovery' : '/extension/panel.html'),
  ),
);
