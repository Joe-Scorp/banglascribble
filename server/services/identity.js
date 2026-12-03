// server/services/identity.js
// Anonymous per-browser id kept in an httpOnly cookie. It is random, contains no personal data,
// and is only used for vote de-duplication and feedback rate limits.
const crypto = require('crypto');
const ID_RE = /^[a-f0-9]{32}$/;

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function middleware(req, res, next) {
  const c = parseCookies(req.headers.cookie);
  let id = c.bsid;
  if (!ID_RE.test(id || '')) {
    id = crypto.randomBytes(16).toString('hex');
    res.cookie('bsid', id, { httpOnly: true, sameSite: 'lax', secure: req.secure, maxAge: 1000 * 60 * 60 * 24 * 730, path: '/' });
  }
  req.browserId = id;
  next();
}

function fromSocket(socket) {
  const id = parseCookies(socket.handshake.headers.cookie).bsid;
  return ID_RE.test(id || '') ? id : null;
}

module.exports = { middleware, fromSocket, parseCookies };
