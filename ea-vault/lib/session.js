// Signed, HttpOnly cookies — no database needed for the preview.
// Real version: store the PIN hash per user in Supabase instead of a cookie.
const crypto = require('crypto');

function secret() {
  const s = process.env.EA_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error('EA_SESSION_SECRET is missing (min 32 chars)');
  return s;
}

function mac(payload) {
  return crypto.createHmac('sha256', secret()).update(payload).digest('base64url');
}

function sign(obj) {
  const p = Buffer.from(JSON.stringify(obj)).toString('base64url');
  return p + '.' + mac(p);
}

function unsign(value) {
  if (!value || typeof value !== 'string') return null;
  const [p, m] = value.split('.');
  if (!p || !m) return null;
  const expected = mac(p);
  if (expected.length !== m.length) return null;
  if (!crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(m))) return null;
  try { return JSON.parse(Buffer.from(p, 'base64url').toString('utf8')); } catch { return null; }
}

function readCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function cookieString(name, value, maxAgeSec) {
  return [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Strict',
    `Max-Age=${maxAgeSec}`,
  ].join('; ');
}

module.exports = { sign, unsign, readCookies, cookieString };
