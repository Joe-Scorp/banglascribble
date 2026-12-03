// server/services/rateLimit.js  - small in-memory sliding-window limiter
function createLimiter({ windowMs, max }) {
  const hits = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, arr] of hits) {
      const kept = arr.filter(t => now - t < windowMs);
      if (kept.length) hits.set(k, kept); else hits.delete(k);
    }
  }, Math.min(windowMs, 60000));
  timer.unref();
  return {
    // check and count one attempt
    hit(key) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
      if (arr.length >= max) return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - arr[0])) / 1000) };
      arr.push(now); hits.set(key, arr);
      return { ok: true };
    },
    // look without counting
    peek(key) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter(t => now - t < windowMs);
      return arr.length >= max ? { ok: false, retryAfterSec: Math.ceil((windowMs - (now - arr[0])) / 1000) } : { ok: true };
    },
    reset(key) { hits.delete(key); }
  };
}
module.exports = { createLimiter };
