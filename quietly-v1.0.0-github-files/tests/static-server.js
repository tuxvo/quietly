// A plain file server with NO API and NO security headers, like a free static host. Used by the tests.
//   root: site at /           spa: site at /, every unknown path answers with index.html (200), like Cloudflare Pages
//   sub:  site at /quietly/   (like a GitHub project page); anything else is 404
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = process.env.SITE_ROOT || path.resolve(__dirname, '..');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml' };
const fileHeaders = () => ({});   // a plain host: no extra headers
module.exports = (mode, port) => new Promise((resolve) => {
  const base = mode === 'sub' ? '/quietly' : '';
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    let p = url.pathname;
    if (base) {
      if (p === base) { res.writeHead(301, { Location: base + '/' }); return res.end(); }
      if (!p.startsWith(base + '/')) { res.writeHead(404); return res.end('not found'); }
      p = p.slice(base.length);
    }
    let file = path.join(ROOT, p === '/' ? 'index.html' : p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (mode === 'spa') { res.writeHead(200, { ...fileHeaders(), 'Content-Type': MIME['.html'] }); return fs.createReadStream(path.join(ROOT, 'index.html')).pipe(res); }
      res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found');
    }
    res.writeHead(200, { ...fileHeaders(), 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  server.listen(port, () => resolve({ server, url: 'http://localhost:' + port + base + '/' }));
});
