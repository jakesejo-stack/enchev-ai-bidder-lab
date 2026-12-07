// Local stand-in for Vercel: static files with cleanUrls + vercel.json headers, /api/* -> Node handlers.
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(process.argv[2]); const port = +process.argv[3] || 4310;
const vj = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const hdrs = vj.headers[0].headers;
const T = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
http.createServer(async (req, res) => {
  for (const h of hdrs) res.setHeader(h.key, h.value);
  req.headers['x-forwarded-host'] = req.headers.host;
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/')) {
    const f = path.join(root, u.pathname.replace(/\/$/, '') + '.js');
    if (!f.startsWith(root) || !fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
    try { return await require(f)(req, res); } catch (e) { res.statusCode = 500; return res.end(String(e)); }
  }
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  let f = path.join(root, p); if (!path.extname(f)) f += '.html';
  if (!f.startsWith(root) || !fs.existsSync(f) || /^\/(api|lib)\//.test(p)) { res.statusCode = 404; return res.end('404'); }
  res.setHeader('Content-Type', T[path.extname(f)] || 'application/octet-stream'); fs.createReadStream(f).pipe(res);
}).listen(port, () => console.log('listening ' + port));
