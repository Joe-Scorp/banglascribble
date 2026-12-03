// server/services/WordStore.js
// Single source of truth for words. Reads from PostgreSQL into an in-memory cache (so the game
// never waits on the database), and falls back to the seed JSON files when the DB is unavailable.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');

const LANGS = ['bn', 'en'];
const SEED_FILES = { bn: 'words.json', en: 'words_en.json' };
const DEFAULT_CAT = { bn: 'সাধারণ', en: 'General' };

function normKey(lang, text) {
  let s = String(text || '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').trim().replace(/\s+/g, ' ');
  return s.toLowerCase();
}
function cleanWord(lang, text) {
  let s = String(text || '').normalize('NFC').replace(/[\u200B\u200E\u200F\uFEFF]/g, '').trim().replace(/\s+/g, ' ');
  if (lang === 'en') s = s.toLowerCase();
  return s;
}
function validateWord(lang, word) {
  if (!word) return 'Word is empty';
  if (word.length > 40) return 'Word is too long (max 40 characters)';
  if (/[<>"\\\u0000-\u001f]/.test(word)) return 'Word contains invalid characters';
  if (lang === 'en' && !/^[a-z][a-z' -]*$/.test(word)) return 'English words may only contain letters, spaces, hyphens and apostrophes';
  return null;
}
const DIFFS = ['easy', 'medium', 'hard'];

class WordStore {
  constructor() {
    this.cache = { bn: this.emptyCache(), en: this.emptyCache() };
    this.mode = 'seed'; // 'db' | 'seed'
    this.changeListeners = [];
    this.statBuf = new Map(); // id -> {o,s,g}
    this.threshold = config.DEFAULT_HARD_VOTE_THRESHOLD;
    this.voteRate = new Map(); // voterHash -> [timestamps]
  }

  emptyCache() { return { active: [], activeIds: new Set(), allKeys: new Set(), categories: [], total: 0 }; }
  onChange(fn) { this.changeListeners.push(fn); }
  emitChange(lang) { for (const fn of this.changeListeners) { try { fn(lang); } catch (e) { console.error(e); } } }

  // ---------- Loading ----------
  loadSeedFile(lang) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '../data', SEED_FILES[lang]), 'utf8'));
      return (raw.words || []).map((w, i) => ({
        word: cleanWord(lang, w.word), category: w.category || DEFAULT_CAT[lang], difficulty: DIFFS.includes(w.difficulty) ? w.difficulty : 'easy', _i: i
      })).filter(w => w.word);
    } catch (e) { return []; }
  }

  applyList(lang, rows) {
    const active = rows.filter(r => r.status === 'active').map(r => ({ id: r.id, word: r.word, category: r.category, difficulty: r.difficulty }));
    const cats = [...new Set(active.map(w => w.category).filter(Boolean))];
    this.cache[lang] = {
      active, activeIds: new Set(active.map(w => w.id)),
      allKeys: new Set(rows.map(r => normKey(lang, r.word))), categories: cats, total: rows.length
    };
  }

  loadSeedMode() {
    for (const lang of LANGS) {
      const seed = this.loadSeedFile(lang);
      this.applyList(lang, seed.map(w => ({ ...w, id: `seed-${lang}-${w._i}`, status: 'active' })));
    }
    this.mode = 'seed';
    for (const lang of LANGS) this.emitChange(lang); // decks must pick up the seed words
  }

  async init() {
    this.loadSeedMode();
    db.onReady(async () => { await this.seedIfEmpty(); await this.reload(); await this.loadSettings(); });
    setInterval(() => this.flushStats().catch(() => {}), 15000).unref();
    // Pick up edits made by another server instance (future scaling) without redeploy.
    setInterval(() => { if (db.isReady()) this.reload().catch(() => {}); }, 60000).unref();
  }

  async loadSettings() {
    try {
      const r = await db.query("SELECT value FROM app_settings WHERE key='hard_vote_threshold'");
      if (r.rows[0]) this.threshold = Math.max(1, Math.min(20, parseInt(r.rows[0].value, 10) || 3));
    } catch (e) { /* keep default */ }
  }

  async setThreshold(n) {
    n = Math.max(1, Math.min(20, parseInt(n, 10) || 3));
    await db.query(`INSERT INTO app_settings(key,value) VALUES ('hard_vote_threshold',$1::jsonb)
                    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [JSON.stringify(n)]);
    this.threshold = n;
    return n;
  }

  // Import the shipped word files once per language, only if that language has never been seeded.
  async seedIfEmpty() {
    for (const lang of LANGS) {
      const flag = `seeded_${lang}`;
      const done = await db.query('SELECT 1 FROM app_settings WHERE key=$1', [flag]);
      if (done.rows.length) continue;
      const seed = this.loadSeedFile(lang);
      if (!seed.length) continue;
      await db.tx(async (c) => {
        const BATCH = 500;
        for (let i = 0; i < seed.length; i += BATCH) {
          const part = seed.slice(i, i + BATCH);
          const vals = []; const ph = [];
          part.forEach((w, j) => {
            vals.push(lang, w.word, normKey(lang, w.word), w.category, w.difficulty);
            ph.push(`($${j * 5 + 1},$${j * 5 + 2},$${j * 5 + 3},$${j * 5 + 4},$${j * 5 + 5})`);
          });
          await c.query(`INSERT INTO words (language, word, word_key, category, difficulty) VALUES ${ph.join(',')} ON CONFLICT DO NOTHING`, vals);
        }
        await c.query("INSERT INTO app_settings(key,value) VALUES ($1,'true'::jsonb) ON CONFLICT DO NOTHING", [flag]);
      });
      console.log(`[words] seeded ${seed.length} ${lang} words into the database`);
    }
  }

  async reload(lang) {
    if (!db.isReady()) return false;
    const langs = lang ? [lang] : LANGS;
    for (const l of langs) {
      const r = await db.query('SELECT id, word, category, difficulty, status FROM words WHERE language=$1', [l]);
      this.applyList(l, r.rows);
    }
    this.mode = 'db';
    for (const l of langs) this.emitChange(l);
    return true;
  }

  // ---------- Reads used by the game ----------
  getActive(lang) { return this.cache[lang] ? this.cache[lang].active : []; }
  isActive(lang, id) { return this.cache[lang].activeIds.has(id); }
  hasWord(lang, text) { return this.cache[lang].allKeys.has(normKey(lang, text)); }
  categories(lang) { return this.cache[lang].categories; }
  count(lang) { return this.cache[lang].active.length; }

  // ---------- Statistics (buffered, written in batches) ----------
  bump(id, field) {
    if (typeof id !== 'number') return;
    const b = this.statBuf.get(id) || { o: 0, s: 0, g: 0 };
    b[field]++;
    this.statBuf.set(id, b);
  }
  recordOffered(words) { for (const w of words) this.bump(w.id, 'o'); }
  recordSelected(id) { this.bump(id, 's'); }
  recordGuessed(id) { this.bump(id, 'g'); }

  async flushStats() {
    if (!this.statBuf.size || !db.isReady()) return; // keep buffering while DB is down
    const snap = this.statBuf; this.statBuf = new Map();
    const ids = [], o = [], s = [], g = [];
    for (const [id, b] of snap) { ids.push(id); o.push(b.o); s.push(b.s); g.push(b.g); }
    try {
      await db.query(`UPDATE words w SET offered_count = w.offered_count + u.o, selected_count = w.selected_count + u.s,
                      guessed_count = w.guessed_count + u.g
                      FROM unnest($1::int[], $2::int[], $3::int[], $4::int[]) AS u(id,o,s,g) WHERE w.id = u.id`, [ids, o, s, g]);
    } catch (e) {
      for (const [id, b] of snap) { // put it back, nothing is lost
        const cur = this.statBuf.get(id) || { o: 0, s: 0, g: 0 };
        cur.o += b.o; cur.s += b.s; cur.g += b.g; this.statBuf.set(id, cur);
      }
      throw e;
    }
  }

  // ---------- Hard-word votes ----------
  voterHash(rawId) {
    return crypto.createHash('sha256').update(String(rawId) + '|' + (config.SESSION_SECRET || 'bs')).digest('hex');
  }

  async vote(wordId, rawVoterId) {
    if (typeof wordId !== 'number') return { ok: false, error: 'unavailable' };
    if (!db.isReady()) return { ok: false, error: 'unavailable' };
    const vh = this.voterHash(rawVoterId);
    // light abuse limit: 40 votes per hour per browser
    const now = Date.now();
    const arr = (this.voteRate.get(vh) || []).filter(t => now - t < 3600000);
    if (arr.length >= 40) return { ok: false, error: 'rate' };
    arr.push(now); this.voteRate.set(vh, arr);

    let result;
    try {
      result = await db.tx(async (c) => {
        const w = (await c.query('SELECT id, language, status FROM words WHERE id=$1 FOR UPDATE', [wordId])).rows[0];
        if (!w) return { ok: false, error: 'not_found' };
        const ins = await c.query('INSERT INTO word_votes (word_id, voter_hash) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING 1', [wordId, vh]);
        const counted = ins.rowCount === 1;
        const votes = (await c.query('SELECT count(*)::int AS n FROM word_votes WHERE word_id=$1', [wordId])).rows[0].n;
        let hidden = w.status === 'hidden';
        let newlyHidden = false;
        await c.query('UPDATE words SET hard_votes=$2, updated_at=now() WHERE id=$1', [wordId, votes]);
        if (votes >= this.threshold && w.status === 'active') {
          await c.query("UPDATE words SET status='hidden', hidden_reason='votes', hidden_at=now() WHERE id=$1", [wordId]);
          hidden = true; newlyHidden = true;
          await c.query("INSERT INTO activity_log(type, detail) SELECT 'word_hidden', word || ' (' || language || ') hidden by ' || $2 || ' votes' FROM words WHERE id=$1", [wordId, votes]);
        }
        return { ok: true, counted, votes, hidden, newlyHidden, language: w.language };
      });
    } catch (e) {
      console.error('[words] vote failed:', e.message);
      return { ok: false, error: 'unavailable' };
    }
    if (result.ok && result.newlyHidden) await this.reload(result.language).catch(() => {});
    return result;
  }

  // ---------- Admin operations ----------
  requireDb() { if (!db.isReady()) throw new db.DbUnavailableError(); }

  async list({ lang, status, q, sort, order, page, pageSize }) {
    this.requireDb();
    const where = []; const p = [];
    if (LANGS.includes(lang)) { p.push(lang); where.push(`language=$${p.length}`); }
    if (['active', 'hidden'].includes(status)) { p.push(status); where.push(`status=$${p.length}`); }
    if (q) { p.push('%' + String(q).replace(/[\\%_]/g, m => '\\' + m).slice(0, 60) + '%'); where.push(`word ILIKE $${p.length}`); }
    const sortMap = { id: 'id', word: 'word', votes: 'hard_votes', offered: 'offered_count', selected: 'selected_count', guessed: 'guessed_count', created: 'created_at', category: 'category' };
    const col = sortMap[sort] || 'id';
    const dir = order === 'asc' ? 'ASC' : 'DESC';
    pageSize = Math.max(5, Math.min(200, parseInt(pageSize, 10) || 50));
    page = Math.max(1, parseInt(page, 10) || 1);
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = (await db.query(`SELECT count(*)::int AS n FROM words ${w}`, p)).rows[0].n;
    const rows = (await db.query(
      `SELECT id, language, word, category, difficulty, status, hidden_reason, hidden_at, hard_votes, offered_count, selected_count, guessed_count, created_at
       FROM words ${w} ORDER BY ${col} ${dir}, id ASC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`, p)).rows;
    return { total, page, pageSize, items: rows };
  }

  prepare(lang, word, category, difficulty) {
    if (!LANGS.includes(lang)) return { error: 'Invalid language' };
    const w = cleanWord(lang, word);
    const err = validateWord(lang, w);
    if (err) return { error: err };
    const cat = String(category || '').trim().slice(0, 40) || DEFAULT_CAT[lang];
    const diff = DIFFS.includes(difficulty) ? difficulty : 'easy';
    return { word: w, key: normKey(lang, w), category: cat, difficulty: diff };
  }

  async add(lang, word, category, difficulty) {
    this.requireDb();
    const p = this.prepare(lang, word, category, difficulty);
    if (p.error) return { ok: false, error: p.error };
    const r = await db.query(`INSERT INTO words (language, word, word_key, category, difficulty) VALUES ($1,$2,$3,$4,$5)
                              ON CONFLICT DO NOTHING RETURNING id`, [lang, p.word, p.key, p.category, p.difficulty]);
    if (!r.rowCount) return { ok: false, error: 'This word already exists' };
    await this.reload(lang);
    return { ok: true, id: r.rows[0].id };
  }

  // Lines: "word" or "word|category|difficulty". One per line, or comma separated on a single line.
  async bulkAdd(lang, text, defCategory, defDifficulty) {
    this.requireDb();
    if (!LANGS.includes(lang)) return { ok: false, error: 'Invalid language' };
    const raw = String(text || '').slice(0, 200000);
    const parts = (raw.includes('\n') ? raw.split(/\r?\n/) : raw.split(',')).map(s => s.trim()).filter(Boolean).slice(0, 2000);
    let added = 0, duplicates = 0; const invalid = [];
    await db.tx(async (c) => {
      for (const line of parts) {
        const [w, cat, diff] = line.split('|').map(s => s.trim());
        const p = this.prepare(lang, w, cat || defCategory, (diff || defDifficulty || '').toLowerCase());
        if (p.error) { invalid.push(`${line.slice(0, 40)}: ${p.error}`); continue; }
        const r = await c.query('INSERT INTO words (language, word, word_key, category, difficulty) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
          [lang, p.word, p.key, p.category, p.difficulty]);
        if (r.rowCount) added++; else duplicates++;
      }
    });
    await this.reload(lang);
    return { ok: true, added, duplicates, invalid: invalid.slice(0, 30), invalidCount: invalid.length };
  }

  async edit(id, { word, category, difficulty }) {
    this.requireDb();
    const cur = (await db.query('SELECT id, language FROM words WHERE id=$1', [id])).rows[0];
    if (!cur) return { ok: false, error: 'Word not found' };
    const p = this.prepare(cur.language, word, category, difficulty);
    if (p.error) return { ok: false, error: p.error };
    try {
      await db.query('UPDATE words SET word=$2, word_key=$3, category=$4, difficulty=$5, updated_at=now() WHERE id=$1', [id, p.word, p.key, p.category, p.difficulty]);
    } catch (e) {
      if (e.code === '23505') return { ok: false, error: 'Another word with this text already exists' };
      throw e;
    }
    await this.reload(cur.language);
    return { ok: true };
  }

  async remove(ids) {
    this.requireDb();
    const r = await db.query('DELETE FROM words WHERE id = ANY($1::int[]) RETURNING language', [ids]);
    for (const l of new Set(r.rows.map(x => x.language))) await this.reload(l);
    return { ok: true, deleted: r.rowCount };
  }

  async hide(ids) {
    this.requireDb();
    const r = await db.query("UPDATE words SET status='hidden', hidden_reason='admin', hidden_at=now(), updated_at=now() WHERE id = ANY($1::int[]) AND status='active' RETURNING language", [ids]);
    for (const l of new Set(r.rows.map(x => x.language))) await this.reload(l);
    return { ok: true, changed: r.rowCount };
  }

  // Restoring clears the votes so the word is not instantly hidden again.
  async restore(ids) {
    this.requireDb();
    const r = await db.tx(async (c) => {
      await c.query('DELETE FROM word_votes WHERE word_id = ANY($1::int[])', [ids]);
      return c.query("UPDATE words SET status='active', hidden_reason=NULL, hidden_at=NULL, hard_votes=0, updated_at=now() WHERE id = ANY($1::int[]) AND status='hidden' RETURNING language", [ids]);
    });
    for (const l of new Set(r.rows.map(x => x.language))) await this.reload(l);
    return { ok: true, changed: r.rowCount };
  }

  async votesFor(id) {
    this.requireDb();
    const r = await db.query('SELECT created_at FROM word_votes WHERE word_id=$1 ORDER BY created_at', [id]);
    return r.rows;
  }

  async summary() {
    this.requireDb();
    const r = await db.query(`SELECT language, status, count(*)::int AS n FROM words GROUP BY language, status`);
    return r.rows;
  }
}

module.exports = new WordStore();
module.exports.normKey = normKey;
