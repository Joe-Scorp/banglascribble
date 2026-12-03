// server/services/stats.js
// Game counters and the recent-activity feed. Falls back to in-memory numbers if the DB is down.
const db = require('../db');

const mem = { startedSinceBoot: 0, completedSinceBoot: 0, bootedAt: Date.now() };

async function gameStarted(language, isPrivate, players) {
  mem.startedSinceBoot++;
  if (!db.isReady()) return null;
  try {
    const r = await db.query('INSERT INTO games (language, is_private, players) VALUES ($1,$2,$3) RETURNING id', [language, !!isPrivate, players]);
    return r.rows[0].id;
  } catch (e) { return null; }
}
async function gameCompleted(id) {
  mem.completedSinceBoot++;
  if (!id || !db.isReady()) return;
  try { await db.query('UPDATE games SET completed_at=now() WHERE id=$1', [id]); } catch (e) { /* ignore */ }
}
async function log(type, detail) {
  if (!db.isReady()) return;
  try {
    await db.query('INSERT INTO activity_log (type, detail) VALUES ($1,$2)', [type, String(detail || '').slice(0, 300)]);
    await db.query('DELETE FROM activity_log WHERE id < (SELECT COALESCE(MAX(id),0) - 300 FROM activity_log)');
  } catch (e) { /* ignore */ }
}
async function summary() {
  const out = { memory: mem };
  if (!db.isReady()) return out;
  const q = async (sql) => (await db.query(sql)).rows;
  out.todayCompleted = (await q("SELECT count(*)::int n FROM games WHERE completed_at >= date_trunc('day', now())"))[0].n;
  out.todayStarted = (await q("SELECT count(*)::int n FROM games WHERE started_at >= date_trunc('day', now())"))[0].n;
  out.totalCompleted = (await q('SELECT count(*)::int n FROM games WHERE completed_at IS NOT NULL'))[0].n;
  out.totalStarted = (await q('SELECT count(*)::int n FROM games'))[0].n;
  out.byLanguage = await q("SELECT language, count(*)::int n FROM games WHERE completed_at IS NOT NULL GROUP BY language");
  out.recent = await q('SELECT type, detail, created_at FROM activity_log ORDER BY id DESC LIMIT 25');
  return out;
}
module.exports = { gameStarted, gameCompleted, log, summary };
