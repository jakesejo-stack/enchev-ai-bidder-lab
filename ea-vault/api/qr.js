// /api/qr?path=/vault?next=/payments → SVG QR code pointing to this same site.
// Only paths on this site are allowed, so the QR can't be turned into a link elsewhere.
const QRCode = require('../lib/qrcode');
const QRErrorCorrectLevel = require('../lib/qrcode/QRErrorCorrectLevel');

module.exports = function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  let path = url.searchParams.get('path') || '/vault';
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) path = '/vault';

  const host = req.headers['x-forwarded-host'] || req.headers.host;
  const target = `https://${host}${path}`;

  const qr = new QRCode(-1, QRErrorCorrectLevel.M);
  qr.addData(target);
  qr.make();

  const n = qr.getModuleCount();
  const quiet = 4;
  const size = n + quiet * 2;
  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) rects += `M${c + quiet} ${r + quiet}h1v1h-1z`;
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="#fff"/><path d="${rects}" fill="#08090D"/></svg>`;

  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/svg+xml');
  res.setHeader('Cache-Control', 'no-store');
  res.end(svg);
};
