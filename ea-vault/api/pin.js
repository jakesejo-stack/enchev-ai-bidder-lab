// /api/pin — passcode for the Bidding Vault (Портфейл)
// GET  → { hasPin, unlocked, lockedFor }
// POST { action: "set", pin, currentPin? } → choose / change the 6-digit code
// POST { action: "verify", pin }          → unlock for 15 minutes
// POST { action: "lock" }                 → lock now
const crypto = require('crypto');
const { sign, unsign, readCookies, cookieString } = require('../lib/session');

const PIN_COOKIE = 'ea_pin';
const SESSION_COOKIE = 'ea_vault';
const SESSION_SEC = 15 * 60;
const PIN_COOKIE_SEC = 365 * 24 * 3600;
const MAX_FAILS = 5;
const LOCK_SEC = 5 * 60;

const WEAK = new Set(['000000', '111111', '222222', '333333', '444444', '555555', '666666',
  '777777', '888888', '999999', '123456', '654321', '012345', '123123', '112233']);

function hashPin(pin, salt) {
  return crypto.scryptSync(pin, salt, 32).toString('base64url');
}

function checkPin(pin, rec) {
  const h = Buffer.from(hashPin(pin, rec.salt));
  const stored = Buffer.from(rec.hash);
  return h.length === stored.length && crypto.timingSafeEqual(h, stored);
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin fetches may omit it; cookies are SameSite=Strict anyway
  const host = req.headers['x-forwarded-host'] || req.headers.host;
  try { return new URL(origin).host === host; } catch { return false; }
}

function send(res, status, data, cookies = []) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end(JSON.stringify(data));
}

module.exports = async function handler(req, res) {
  let jar, rec, session;
  try {
    jar = readCookies(req);
    rec = unsign(jar[PIN_COOKIE]);
    session = unsign(jar[SESSION_COOKIE]);
  } catch (e) {
    return send(res, 500, { error: 'Server not configured (EA_SESSION_SECRET).' });
  }
  const now = Math.floor(Date.now() / 1000);
  const unlocked = !!(session && session.exp > now && rec && session.pinId === rec.id);
  const lockedFor = rec && rec.lockUntil > now ? rec.lockUntil - now : 0;

  if (req.method === 'GET') {
    return send(res, 200, { hasPin: !!rec, unlocked, lockedFor, expiresIn: unlocked ? session.exp - now : 0 });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' });
  if (!sameOrigin(req)) return send(res, 403, { error: 'Forbidden' });

  const body = await readBody(req);
  const action = body.action;
  const pin = String(body.pin || '');

  if (action === 'lock') {
    return send(res, 200, { ok: true }, [cookieString(SESSION_COOKIE, '', 0)]);
  }

  if (action === 'set') {
    if (!/^\d{6}$/.test(pin)) return send(res, 400, { error: 'Your passcode must be 6 digits.' });
    if (WEAK.has(pin)) return send(res, 400, { error: 'That passcode is too easy to guess. Choose another one.' });
    if (rec) {
      if (lockedFor) return send(res, 429, { error: 'Locked. Try again later.', lockedFor });
      const cur = String(body.currentPin || '');
      if (!/^\d{6}$/.test(cur) || !checkPin(cur, rec)) {
        return send(res, 401, { error: 'Your current passcode is wrong.' });
      }
    }
    const salt = crypto.randomBytes(16).toString('base64url');
    const next = { id: crypto.randomBytes(8).toString('base64url'), salt, hash: hashPin(pin, salt), fails: 0, lockUntil: 0 };
    const sess = { pinId: next.id, exp: now + SESSION_SEC };
    return send(res, 200, { ok: true }, [
      cookieString(PIN_COOKIE, sign(next), PIN_COOKIE_SEC),
      cookieString(SESSION_COOKIE, sign(sess), SESSION_SEC),
    ]);
  }

  if (action === 'verify') {
    if (!rec) return send(res, 404, { error: 'You have no passcode yet. Create one in your profile.' });
    if (lockedFor) return send(res, 429, { error: 'Too many attempts.', lockedFor });
    if (!/^\d{6}$/.test(pin)) return send(res, 400, { error: 'Enter 6 digits.' });

    if (checkPin(pin, rec)) {
      const updated = { ...rec, fails: 0, lockUntil: 0 };
      const sess = { pinId: rec.id, exp: now + SESSION_SEC };
      return send(res, 200, { ok: true }, [
        cookieString(PIN_COOKIE, sign(updated), PIN_COOKIE_SEC),
        cookieString(SESSION_COOKIE, sign(sess), SESSION_SEC),
      ]);
    }
    const fails = (rec.fails || 0) + 1;
    const locked = fails >= MAX_FAILS;
    const updated = { ...rec, fails: locked ? 0 : fails, lockUntil: locked ? now + LOCK_SEC : 0 };
    return send(res, locked ? 429 : 401, {
      error: locked ? 'Too many attempts. Try again in 5 minutes.' : 'Wrong passcode.',
      attemptsLeft: locked ? 0 : MAX_FAILS - fails,
      lockedFor: locked ? LOCK_SEC : 0,
    }, [cookieString(PIN_COOKIE, sign(updated), PIN_COOKIE_SEC)]);
  }

  return send(res, 400, { error: 'Unknown action' });
};
