// server/admin/auth.js
// Admin authentication. The password is NEVER stored in the code:
//  - first source: ADMIN_PASSWORD environment variable
//  - after the admin changes it in the dashboard: a scrypt hash in the database (takes over from the env var)
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const { parseCookies } = require('../services/identity');
const { createLimiter } = require('../services/rateLimit');

const COOKIE = 'bs_admin';
const loginLimiter = createLimiter({ windowMs: 15 * 60 * 1000, max: 5 });
const memSessions = new Map(); // tokenHash -> expiresAt
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const safeEq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function scrypt(password, salt) { return crypto.scryptSync(String(password), salt, 64).toString('hex'); }

async function dbRecord() {
  if (!db.isReady()) return null;
  try { const r = await db.query("SELECT value FROM app_settings WHERE key='admin_password'"); return r.rows[0] ? r.rows[0].value : null; }
  catch (e) { return null; }
}

async function configured() { return !!(config.ADMIN_PASSWORD || await dbRecord()); }

async function verifyPassword(password) {
  if (typeof password !== 'string' || !password || password.length > 200) return false;
  const rec = await dbRecord();
  if (rec) return safeEq(scrypt(password, rec.salt), rec.hash);
  if (config.ADMIN_PASSWORD) return safeEq(sha(password), sha(config.ADMIN_PASSWORD));
  return false;
}

async function setPassword(newPassword) {
  if (!db.isReady()) throw new db.DbUnavailableError();
  const salt = crypto.randomBytes(16).toString('hex');
  await db.query(`INSERT INTO app_settings(key,value) VALUES ('admin_password',$1::jsonb)
                  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify({ salt, hash: scrypt(newPassword, salt) })]);
  // password changed: end every existing session
  memSessions.clear();
  await db.query('DELETE FROM admin_sessions');
}

async function createSession(req, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + config.ADMIN_SESSION_HOURS * 3600 * 1000;
  memSessions.set(sha(token), exp);
  if (db.isReady()) {
    try {
      await db.query('INSERT INTO admin_sessions(token_hash, expires_at) VALUES ($1, to_timestamp($2))', [sha(token), exp / 1000]);
      await db.query('DELETE FROM admin_sessions WHERE expires_at < now()');
    } catch (e) { /* memory session still works */ }
  }
  res.cookie(COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: req.secure, maxAge: config.ADMIN_SESSION_HOURS * 3600 * 1000, path: '/' });
}

async function sessionValid(token) {
  if (!token) return false;
  const h = sha(token);
  const mem = memSessions.get(h);
  if (mem) { if (mem > Date.now()) return true; memSessions.delete(h); return false; }
  if (!db.isReady()) return false;
  try {
    const r = await db.query('SELECT extract(epoch from expires_at)*1000 AS exp FROM admin_sessions WHERE token_hash=$1', [h]);
    if (r.rows[0] && Number(r.rows[0].exp) > Date.now()) { memSessions.set(h, Number(r.rows[0].exp)); return true; }
  } catch (e) { /* ignore */ }
  return false;
}

async function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) {
    memSessions.delete(sha(token));
    if (db.isReady()) { try { await db.query('DELETE FROM admin_sessions WHERE token_hash=$1', [sha(token)]); } catch (e) { /* ignore */ } }
  }
  res.clearCookie(COOKIE, { path: '/' });
}

// Blocks everything except a valid admin session. Changing requests must also carry the custom
// header (a browser cannot send it cross-site without permission), on top of SameSite=Strict cookies.
async function requireAdmin(req, res, next) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!(await sessionValid(token))) return res.status(401).json({ error: 'Not logged in' });
  if (!['GET', 'HEAD'].includes(req.method) && req.get('X-Requested-With') !== 'bsadmin') {
    return res.status(403).json({ error: 'Bad request origin' });
  }
  req.adminToken = token;
  next();
}

module.exports = { verifyPassword, setPassword, createSession, destroySession, requireAdmin, sessionValid, configured, loginLimiter, COOKIE };
