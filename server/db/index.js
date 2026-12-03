// server/db/index.js
// PostgreSQL (Neon) connection, migrations, and "degraded mode" handling.
// If the database is missing or down, the game keeps running from the seed word files
// and every write that needs the database fails loudly (it never pretends to save).
const fs = require('fs');
const path = require('path');
const { Pool } = require('pg');
const config = require('../config');

const state = {
  pool: null,
  ready: false,
  lastError: null,
  configured: !!config.DATABASE_URL,
  listeners: []
};

function buildPoolConfig(url) {
  // Neon strings contain ?sslmode=require&channel_binding=require. We read the SSL choice
  // ourselves and strip those parameters so every pg version behaves the same.
  const u = new URL(url);
  u.searchParams.delete('sslmode');
  u.searchParams.delete('channel_binding');
  const local = ['localhost', '127.0.0.1', '::1'].includes(u.hostname);
  const useSsl = config.DATABASE_SSL !== 'disable' && !local;
  return {
    connectionString: u.toString(),
    ssl: useSsl ? { rejectUnauthorized: true } : false,
    max: 6,
    idleTimeoutMillis: 30000,       // Neon closes idle connections; do not keep stale ones
    connectionTimeoutMillis: 10000, // Neon may need a moment to wake up
    keepAlive: true
  };
}

function onReady(fn) { state.listeners.push(fn); }

async function runMigrations() {
  const dir = path.join(__dirname, 'migrations');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const client = await state.pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock(727272)'); // two instances must not migrate at once
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
    const done = new Set((await client.query('SELECT id FROM schema_migrations')).rows.map(r => r.id));
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = fs.readFileSync(path.join(dir, f), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [f]);
        await client.query('COMMIT');
        console.log(`[db] applied migration ${f}`);
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      }
    }
  } finally {
    try { await client.query('SELECT pg_advisory_unlock(727272)'); } catch (e) { /* ignore */ }
    client.release();
  }
}

async function connect() {
  if (!state.configured) return false;
  if (!state.pool) {
    state.pool = new Pool(buildPoolConfig(config.DATABASE_URL));
    state.pool.on('error', (err) => { console.error('[db] idle client error:', err.message); });
  }
  try {
    await state.pool.query('SELECT 1');
    await runMigrations();
    const wasReady = state.ready;
    state.ready = true;
    state.lastError = null;
    if (!wasReady) {
      console.log('[db] connected');
      for (const fn of state.listeners) { try { await fn(); } catch (e) { console.error('[db] onReady error:', e); } }
    }
    return true;
  } catch (e) {
    state.ready = false;
    state.lastError = e.message;
    console.error('[db] unavailable:', e.message);
    return false;
  }
}

// Called once at boot. Never throws: the game must start even if the database is down.
async function init() {
  if (!state.configured) {
    console.warn('[db] DATABASE_URL is not set: running in read-only seed mode (admin edits, voting and feedback are disabled).');
    return false;
  }
  const ok = await connect();
  // Keep trying in the background; also notices a database that went away later.
  setInterval(async () => {
    if (state.ready) {
      try { await state.pool.query('SELECT 1'); } catch (e) { state.ready = false; state.lastError = e.message; console.error('[db] lost connection:', e.message); }
    } else {
      await connect();
    }
  }, 30000).unref();
  return ok;
}

class DbUnavailableError extends Error {
  constructor() { super('Database unavailable'); this.code = 'DB_UNAVAILABLE'; }
}

async function query(sql, params) {
  if (!state.ready) throw new DbUnavailableError();
  try {
    return await state.pool.query(sql, params);
  } catch (e) {
    // Connection-level failures flip us into degraded mode; SQL errors (like unique violations) do not.
    if (e.code && /^(ECONN|ETIMEDOUT|ENOTFOUND|57P|08)/.test(String(e.code))) { state.ready = false; state.lastError = e.message; }
    throw e;
  }
}

async function tx(fn) {
  if (!state.ready) throw new DbUnavailableError();
  const client = await state.pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (e2) { /* ignore */ }
    throw e;
  } finally {
    client.release();
  }
}

async function close() { if (state.pool) await state.pool.end(); }

module.exports = {
  init, query, tx, close, onReady, DbUnavailableError,
  isReady: () => state.ready,
  isConfigured: () => state.configured,
  lastError: () => state.lastError
};
