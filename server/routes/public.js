// server/routes/public.js  - public (no login) API: announcements, room lookup, feedback
const express = require('express');
const db = require('../db');
const feedback = require('../services/feedback');
const { createLimiter } = require('../services/rateLimit');

const perBrowser = createLimiter({ windowMs: 3600 * 1000, max: 3 });   // 3 feedback / hour / browser
const perIp = createLimiter({ windowMs: 3600 * 1000, max: 12 });       // backstop (many players can share one phone-network IP)

module.exports = function publicRoutes(roomManager) {
  const r = express.Router();

  r.get('/announcements', async (req, res) => {
    res.set('Cache-Control', 'no-cache');
    if (!db.isReady()) return res.json({ announcement: null });
    try {
      const x = await db.query('SELECT id, text_bn, text_en, updated_at FROM announcements WHERE active=TRUE ORDER BY updated_at DESC LIMIT 1');
      res.json({ announcement: x.rows[0] || null });
    } catch (e) { res.json({ announcement: null }); }
  });

  r.get('/room/:code', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json(roomManager.getRoomInfo(req.params.code));
  });

  // Larger body limit only for this route (base64 screenshot)
  r.post('/feedback', express.json({ limit: '3mb' }), async (req, res) => {
    const b = req.body || {};
    if (b.website) return res.status(400).json({ ok: false, error: 'spam' });              // honeypot field must stay empty
    if (!Number.isFinite(b.elapsed) || b.elapsed < 2500) return res.status(400).json({ ok: false, error: 'spam' }); // bots submit instantly
    const lim = perBrowser.peek(req.browserId);
    if (!lim.ok) return res.status(429).json({ ok: false, error: 'rate', retryAfterSec: lim.retryAfterSec });
    const ipLim = perIp.peek(req.ip);
    if (!ipLim.ok) return res.status(429).json({ ok: false, error: 'rate', retryAfterSec: ipLim.retryAfterSec });
    if (!db.isReady()) return res.status(503).json({ ok: false, error: 'unavailable' });
    try {
      const out = await feedback.submit(b);
      if (!out.ok) return res.status(out.status).json({ ok: false, error: 'invalid', errors: out.errors });
      perBrowser.hit(req.browserId); perIp.hit(req.ip);  // only successful submissions use up the allowance
      res.json({ ok: true });
    } catch (e) {
      console.error('[feedback] error:', e.message);
      res.status(500).json({ ok: false, error: 'server' });
    }
  });

  return r;
};
