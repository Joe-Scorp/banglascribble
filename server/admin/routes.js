// server/admin/routes.js  - everything under /api/admin
const express = require('express');
const db = require('../db');
const config = require('../config');
const auth = require('./auth');
const wordStore = require('../services/WordStore');
const stats = require('../services/stats');

module.exports = function adminRoutes(roomManager) {
  const r = express.Router();
  r.use(express.json({ limit: '300kb' }));
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const wrap = (fn) => async (req, res) => {
    try { await fn(req, res); }
    catch (e) {
      if (e && e.code === 'DB_UNAVAILABLE') return res.status(503).json({ error: 'The database is not available right now. Nothing was saved.', code: 'DB_UNAVAILABLE' });
      console.error('[admin] error:', e);
      res.status(500).json({ error: 'Server error' });
    }
  };
  const ids = (v) => (Array.isArray(v) ? v : [v]).map(n => parseInt(n, 10)).filter(n => Number.isInteger(n) && n > 0).slice(0, 500);
  const idParam = (req) => parseInt(req.params.id, 10);

  // ---------- Session ----------
  r.post('/login', wrap(async (req, res) => {
    const key = req.ip;
    const lim = auth.loginLimiter.peek(key);
    if (!lim.ok) return res.status(429).json({ error: `Too many attempts. Try again in ${Math.ceil(lim.retryAfterSec / 60)} minute(s).` });
    if (!(await auth.configured())) return res.status(503).json({ error: 'Admin password is not configured on the server (set ADMIN_PASSWORD).' });
    if (!(await auth.verifyPassword((req.body || {}).password))) {
      auth.loginLimiter.hit(key);
      await new Promise(ok => setTimeout(ok, 500));
      return res.status(401).json({ error: 'Wrong password' });
    }
    auth.loginLimiter.reset(key);
    await auth.createSession(req, res);
    stats.log('admin_login', 'Admin logged in');
    res.json({ ok: true });
  }));

  r.post('/logout', wrap(async (req, res) => { await auth.destroySession(req, res); res.json({ ok: true }); }));
  r.get('/me', auth.requireAdmin, (req, res) => res.json({ ok: true }));
  r.get('/session', wrap(async (req, res) => {
    const { parseCookies } = require('../services/identity');
    res.json({ loggedIn: await auth.sessionValid(parseCookies(req.headers.cookie)[auth.COOKIE]) });
  }));

  // everything below needs a session
  r.use(auth.requireAdmin);

  r.post('/password', wrap(async (req, res) => {
    const { current, next } = req.body || {};
    if (!(await auth.verifyPassword(current))) return res.status(401).json({ error: 'Current password is wrong' });
    if (typeof next !== 'string' || next.length < 8 || next.length > 100) return res.status(400).json({ error: 'New password must be 8-100 characters' });
    await auth.setPassword(next);
    await auth.createSession(req, res); // keep this browser logged in with a fresh session
    stats.log('admin_password', 'Admin password changed');
    res.json({ ok: true });
  }));

  // ---------- Overview ----------
  r.get('/overview', wrap(async (req, res) => {
    const rooms = roomManager.getStats();
    const out = {
      db: { configured: db.isConfigured(), ready: db.isReady(), error: db.lastError() },
      wordsMode: wordStore.mode,
      online: roomManager.socketToRoom.size,
      rooms: { total: rooms.rooms, byLanguage: rooms.byLanguage },
      activeWords: { bn: wordStore.count('bn'), en: wordStore.count('en') }
    };
    out.games = await stats.summary();
    if (db.isReady()) {
      out.wordSummary = await wordStore.summary();
      out.feedbackNew = (await db.query("SELECT count(*)::int n FROM feedback WHERE status='new'")).rows[0].n;
      out.feedbackTotal = (await db.query('SELECT count(*)::int n FROM feedback')).rows[0].n;
    }
    res.json(out);
  }));

  r.get('/rooms', wrap(async (req, res) => res.json(roomManager.getStats())));

  // ---------- Words ----------
  r.get('/words', wrap(async (req, res) => res.json(await wordStore.list(req.query))));
  r.post('/words', wrap(async (req, res) => {
    const b = req.body || {};
    const out = await wordStore.add(b.language, b.word, b.category, b.difficulty);
    res.status(out.ok ? 200 : 400).json(out);
  }));
  r.post('/words/bulk', wrap(async (req, res) => {
    const b = req.body || {};
    const out = await wordStore.bulkAdd(b.language, b.text, b.category, b.difficulty);
    res.status(out.ok ? 200 : 400).json(out);
  }));
  r.put('/words/:id', wrap(async (req, res) => {
    const out = await wordStore.edit(idParam(req), req.body || {});
    res.status(out.ok ? 200 : 400).json(out);
  }));
  r.delete('/words/:id', wrap(async (req, res) => res.json(await wordStore.remove(ids(req.params.id)))));
  r.post('/words/:id/hide', wrap(async (req, res) => res.json(await wordStore.hide(ids(req.params.id)))));
  r.post('/words/:id/restore', wrap(async (req, res) => res.json(await wordStore.restore(ids(req.params.id)))));
  r.get('/words/:id/votes', wrap(async (req, res) => res.json({ votes: await wordStore.votesFor(idParam(req)) })));
  r.post('/words-bulk', wrap(async (req, res) => {
    const { action, wordIds } = req.body || {};
    const list = ids(wordIds || []);
    if (!list.length) return res.status(400).json({ error: 'No words selected' });
    if (action === 'hide') return res.json(await wordStore.hide(list));
    if (action === 'restore') return res.json(await wordStore.restore(list));
    if (action === 'delete') return res.json(await wordStore.remove(list));
    res.status(400).json({ error: 'Unknown action' });
  }));

  // ---------- Feedback ----------
  r.get('/feedback', wrap(async (req, res) => {
    const status = ['new', 'done'].includes(req.query.status) ? req.query.status : null;
    const page = Math.max(1, parseInt(req.query.page, 10) || 1), size = 20;
    const p = []; let w = '';
    if (status) { p.push(status); w = 'WHERE status=$1'; }
    const total = (await db.query(`SELECT count(*)::int n FROM feedback ${w}`, p)).rows[0].n;
    const items = (await db.query(`SELECT id, name, email, phone, message, status, created_at, (screenshot IS NOT NULL) AS has_screenshot
      FROM feedback ${w} ORDER BY created_at DESC LIMIT ${size} OFFSET ${(page - 1) * size}`, p)).rows;
    res.json({ total, page, pageSize: size, items });
  }));
  r.patch('/feedback/:id', wrap(async (req, res) => {
    const status = (req.body || {}).status;
    if (!['new', 'done'].includes(status)) return res.status(400).json({ error: 'Invalid status' });
    const x = await db.query('UPDATE feedback SET status=$2 WHERE id=$1', [idParam(req), status]);
    res.json({ ok: x.rowCount === 1 });
  }));
  r.delete('/feedback/:id', wrap(async (req, res) => {
    const x = await db.query('DELETE FROM feedback WHERE id=$1', [idParam(req)]);
    res.json({ ok: x.rowCount === 1 });
  }));
  r.get('/feedback/:id/screenshot', wrap(async (req, res) => {
    const x = await db.query('SELECT screenshot, screenshot_mime FROM feedback WHERE id=$1', [idParam(req)]);
    const row = x.rows[0];
    if (!row || !row.screenshot) return res.status(404).end();
    res.set({ 'Content-Type': row.screenshot_mime, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Content-Disposition': 'inline' });
    res.send(row.screenshot);
  }));

  // ---------- Announcements ----------
  const annClean = (b) => ({
    text_bn: String(b.text_bn || '').trim().slice(0, 300),
    text_en: String(b.text_en || '').trim().slice(0, 300),
    active: !!b.active
  });
  r.get('/announcements', wrap(async (req, res) => {
    res.json({ items: (await db.query('SELECT * FROM announcements ORDER BY updated_at DESC')).rows });
  }));
  r.post('/announcements', wrap(async (req, res) => {
    const a = annClean(req.body || {});
    if (!a.text_bn && !a.text_en) return res.status(400).json({ error: 'Write the announcement text (Bengali or English)' });
    const x = await db.query('INSERT INTO announcements (text_bn, text_en, active) VALUES ($1,$2,$3) RETURNING id', [a.text_bn, a.text_en, a.active]);
    res.json({ ok: true, id: x.rows[0].id });
  }));
  r.put('/announcements/:id', wrap(async (req, res) => {
    const a = annClean(req.body || {});
    if (!a.text_bn && !a.text_en) return res.status(400).json({ error: 'Write the announcement text (Bengali or English)' });
    const x = await db.query('UPDATE announcements SET text_bn=$2, text_en=$3, active=$4, updated_at=now() WHERE id=$1', [idParam(req), a.text_bn, a.text_en, a.active]);
    res.json({ ok: x.rowCount === 1 });
  }));
  r.post('/announcements/:id/publish', wrap(async (req, res) => {
    const x = await db.query('UPDATE announcements SET active=$2, updated_at=now() WHERE id=$1', [idParam(req), !!(req.body || {}).active]);
    res.json({ ok: x.rowCount === 1 });
  }));
  r.delete('/announcements/:id', wrap(async (req, res) => {
    const x = await db.query('DELETE FROM announcements WHERE id=$1', [idParam(req)]);
    res.json({ ok: x.rowCount === 1 });
  }));

  // ---------- Settings ----------
  r.get('/settings', wrap(async (req, res) => {
    res.json({ hardVoteThreshold: wordStore.threshold, db: { configured: db.isConfigured(), ready: db.isReady() },
               passwordSource: (await auth.configured()) ? 'set' : 'none' });
  }));
  r.put('/settings', wrap(async (req, res) => {
    const n = await wordStore.setThreshold((req.body || {}).hardVoteThreshold);
    res.json({ ok: true, hardVoteThreshold: n });
  }));

  return r;
};
