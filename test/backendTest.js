// test/backendTest.js
// Integration test against a REAL PostgreSQL. Run:
//   TEST_DATABASE_URL=postgres://user:pass@localhost:5432/db node test/backendTest.js
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
process.env.ADMIN_PASSWORD = 'test-admin-pass';
process.env.SESSION_SECRET = 'test-secret';
process.env.PORT = '3222';
if (!process.env.DATABASE_URL) { console.error('Set TEST_DATABASE_URL'); process.exit(2); }

const assert = require('assert');
const { io: Client } = require('socket.io-client');
const sharp = require('sharp');
const crypto = require('crypto');
const { Pool } = require('pg');

const BASE = 'http://localhost:3222';
let passed = 0, failed = 0;
const check = (name, cond, extra) => { if (cond) { passed++; console.log('  ✓', name); } else { failed++; console.log('  ✗ FAIL:', name, extra !== undefined ? JSON.stringify(extra) : ''); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const bid = () => crypto.randomBytes(16).toString('hex');

let adminCookie = '';
async function http(method, url, body, { cookie, headers, raw } = {}) {
  const h = { ...(headers || {}) };
  if (body !== undefined) h['Content-Type'] = 'application/json';
  if (cookie) h.Cookie = cookie;
  const res = await fetch(BASE + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (raw) return res;
  let json = null; try { json = await res.json(); } catch (e) { /* none */ }
  return { status: res.status, json, headers: res.headers };
}
const admin = (method, url, body) => http(method, '/api/admin' + url, body, { cookie: adminCookie, headers: { 'X-Requested-With': 'bsadmin' } });

function connect(lang, cookieId) {
  return new Promise((resolve) => {
    const s = Client(BASE, { reconnection: false, auth: { lang }, extraHeaders: cookieId ? { cookie: 'bsid=' + cookieId } : {} });
    s.on('connect', () => resolve(s));
  });
}
const emit = (s, ev, ...args) => new Promise(res => s.emit(ev, ...args, res));
const waitEv = (s, ev, ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout waiting ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });

(async () => {
  // clean slate
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  const { start, server } = require('../server/server');
  const wordStore = require('../server/services/WordStore');
  const { getDeck } = require('../server/game/WordDeck');
  await start();
  for (let i = 0; i < 50 && (await http('GET', '/api/info')).json.database !== 'connected'; i++) await sleep(200);
  await sleep(1500);

  console.log('\n[1] Database, migrations, seeding');
  const info = (await http('GET', '/api/info')).json;
  check('database connected', info.database === 'connected', info);
  const cnt = async (lang) => (await pool.query('SELECT count(*)::int n FROM words WHERE language=$1', [lang])).rows[0].n;
  check('Bengali words seeded (2049)', (await cnt('bn')) === 2049, await cnt('bn'));
  check('English words seeded', (await cnt('en')) > 1500, await cnt('en'));
  check('cache loaded from DB', wordStore.mode === 'db' && wordStore.count('bn') === 2049);

  console.log('\n[2] Admin authentication');
  let r = await http('GET', '/api/admin/overview');
  check('dashboard API blocked without login (401)', r.status === 401);
  r = await http('POST', '/api/admin/login', { password: 'wrong' });
  check('wrong password rejected (401)', r.status === 401);
  const rl = await http('POST', '/api/admin/login', { password: 'test-admin-pass' }, { raw: true });
  check('correct password accepted', rl.status === 200);
  const sc = rl.headers.getSetCookie().find(c => c.startsWith('bs_admin='));
  check('session cookie is HttpOnly + SameSite=Strict', /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc), sc);
  adminCookie = sc.split(';')[0];
  r = await http('POST', '/api/admin/words', { language: 'bn', word: 'x' }, { cookie: adminCookie });
  check('mutating request without CSRF header rejected (403)', r.status === 403);
  r = await admin('GET', '/overview');
  check('overview works when logged in', r.status === 200 && r.json.db.ready === true, r.status);
  check('overview has room + word stats', r.json.rooms && r.json.activeWords.bn === 2049, r.json);

  console.log('\n[3] Word management (add / edit / delete / bulk / duplicates)');
  r = await admin('POST', '/words', { language: 'bn', word: 'টেস্টশব্দ', category: 'পরীক্ষা', difficulty: 'easy' });
  check('add Bengali word', r.status === 200 && r.json.id, r.json);
  const bnId = r.json.id;
  check('new Bengali word is live in the game cache immediately', wordStore.getActive('bn').some(w => w.id === bnId));
  r = await admin('POST', '/words', { language: 'bn', word: 'টেস্টশব্দ' });
  check('duplicate rejected', r.status === 400, r.json);
  r = await admin('POST', '/words', { language: 'en', word: 'Test Zebra Crossing', category: 'Test', difficulty: 'medium' });
  check('add English word (stored lowercase)', r.status === 200, r.json);
  const enId = r.json.id;
  r = await admin('POST', '/words', { language: 'en', word: 'bad<script>' });
  check('invalid English word rejected', r.status === 400, r.json);
  r = await admin('PUT', '/words/' + enId, { word: 'test zebra crossing two', category: 'Test', difficulty: 'easy' });
  check('edit word', r.status === 200, r.json);
  r = await admin('GET', '/words?lang=en&q=zebra crossing two');
  check('search finds edited word', r.json.items.length === 1 && r.json.items[0].difficulty === 'easy', r.json);
  r = await admin('POST', '/words/bulk', { language: 'en', text: 'bulkone\nbulktwo|Test|hard\nbulkone\nbad!word', category: 'Bulk' });
  check('bulk add: 2 added, 1 duplicate, 1 invalid', r.json.added === 2 && r.json.duplicates === 1 && r.json.invalidCount === 1, r.json);
  r = await admin('DELETE', '/words/' + enId);
  check('delete word', r.json.deleted === 1);
  check('deleted word gone from game cache', !wordStore.getActive('en').some(w => w.id === enId));

  console.log('\n[4] Hard-word voting (3 different browsers)');
  r = await admin('POST', '/words', { language: 'en', word: 'votetestword', category: 'Test' });
  const vid = r.json.id;
  const v1 = bid(), v2 = bid(), v3 = bid();
  let x = await wordStore.vote(vid, v1);
  check('first vote counted', x.ok && x.counted && x.votes === 1 && !x.hidden, x);
  x = await wordStore.vote(vid, v1);
  check('same browser voting again is NOT counted', x.ok && !x.counted && x.votes === 1, x);
  x = await wordStore.vote(vid, v2);
  check('second browser counted (2 votes), still active', x.counted && x.votes === 2 && !x.hidden, x);
  check('word still active after 2 votes', wordStore.isActive('en', vid));
  x = await wordStore.vote(vid, v3);
  check('third distinct browser hides the word', x.counted && x.votes === 3 && x.hidden, x);
  check('hidden word removed from game cache', !wordStore.isActive('en', vid));
  const dbRow = (await pool.query('SELECT status, hidden_reason, hard_votes FROM words WHERE id=$1', [vid])).rows[0];
  check('DB row: hidden by votes, 3 votes, NOT deleted', dbRow.status === 'hidden' && dbRow.hidden_reason === 'votes' && dbRow.hard_votes === 3, dbRow);
  const deck = getDeck('en'); let leaked = false;
  for (let i = 0; i < 4000; i++) { const w = deck.draw(); if (w.id === vid) { leaked = true; break; } }
  check('hidden word never dealt (4000 draws)', !leaked);
  r = await admin('GET', '/words?status=hidden&lang=en');
  check('hidden word listed in Hidden Words', r.json.items.some(w => w.id === vid));
  r = await admin('POST', `/words/${vid}/restore`);
  check('restore hidden word', r.json.changed === 1);
  check('restored word live again', wordStore.isActive('en', vid));
  x = await wordStore.vote(vid, v1);
  check('after restore votes were reset (1 vote, active)', x.counted && x.votes === 1 && !x.hidden, x);
  // independent by language
  r = await admin('POST', '/words', { language: 'bn', word: 'ভোটপরীক্ষা' });
  const bvid = r.json.id;
  await wordStore.vote(bvid, v1); await wordStore.vote(bvid, v2); x = await wordStore.vote(bvid, v3);
  check('Bengali voting works independently', x.hidden && wordStore.hasWord('bn', 'ভোটপরীক্ষা') && !wordStore.isActive('bn', bvid), x);
  x = await wordStore.vote(999999, v1);
  check('vote on non-existent word rejected', !x.ok, x);
  r = await admin('PUT', '/settings', { hardVoteThreshold: 2 });
  r = await admin('PUT', '/settings', { hardVoteThreshold: 3 });
  check('vote threshold setting saved', r.json.hardVoteThreshold === 3);

  console.log('\n[5] Two languages in live multiplayer');
  const A = await connect('en', bid()), B = await connect('en', bid());
  const C = await connect('bn', bid()), D = await connect('bn', bid());
  const pe1 = await emit(A, 'join_public', { nickname: 'Alice', lang: 'en', clientId: 'aaaaaaaa1' });
  const pe2 = await emit(B, 'join_public', { nickname: 'Bob', lang: 'en', clientId: 'bbbbbbbb1' });
  const pb1 = await emit(C, 'join_public', { nickname: 'রহিম', lang: 'bn', clientId: 'cccccccc1' });
  const pb2 = await emit(D, 'join_public', { nickname: 'করিম', lang: 'bn', clientId: 'dddddddd1' });
  check('English players share an English room', pe1.roomId === pe2.roomId && pe1.language === 'en', [pe1.roomId, pe2.roomId]);
  check('Bengali players share a Bengali room', pb1.roomId === pb2.roomId && pb1.language === 'bn');
  check('English and Bengali public rooms are separate', pe1.roomId !== pb1.roomId);
  const info2 = (await http('GET', '/api/room/' + pe1.roomId)).json;
  check('room lookup API reports language', info2.exists && info2.language === 'en', info2);
  check('unknown room lookup', (await http('GET', '/api/room/ZZZZZZ')).json.exists === false);
  A.disconnect(); B.disconnect(); C.disconnect(); D.disconnect();

  console.log('\n[6] Private English room: word choice, New Words, voting, English guessing');
  const hostCookie = bid(), guestCookie = bid();
  const H = await connect('en', hostCookie), G = await connect('en', guestCookie);
  const created = await emit(H, 'create_private', { nickname: 'Host', lang: 'en', settings: { language: 'en' }, clientId: 'hostclient1' });
  check('private room created as English', created.success && created.language === 'en');
  const joined = await emit(G, 'join_room', { roomId: created.roomId, nickname: 'Guest', lang: 'bn', clientId: 'guestclient1' });
  check('a Bengali-UI player joining an English room gets language=en back', joined.success && joined.language === 'en', joined);
  const chooseH = waitEv(H, 'choose_word').catch(() => null), chooseG = waitEv(G, 'choose_word').catch(() => null);
  const st = await emit(H, 'start_game');
  check('game started', st.success, st);
  const [ch1, ch2] = await Promise.all([chooseH, chooseG]);
  const drawer = ch1 ? H : G; const guesser = ch1 ? G : H; const first = ch1 || ch2;
  check('drawer receives 3 English words', first.words.length === 3 && first.words.every(w => /^[a-z' -]+$/.test(w.word)), first.words);
  check('words carry database ids + New Words available', first.words.every(w => typeof w.id === 'number') && first.newWordsAvailable === true);
  // vote on offered word
  const w0 = first.words[0].word;
  let vr = await emit(drawer, 'vote_hard_word', w0);
  check('vote on an offered word accepted', vr.success, vr);
  vr = await emit(drawer, 'vote_hard_word', w0);
  check('same browser voting again rejected by backend', !vr.success && vr.already, vr);
  vr = await emit(drawer, 'vote_hard_word', 'not-an-offered-word');
  check('vote on a word that was not offered rejected', !vr.success, vr);
  vr = await emit(guesser, 'vote_hard_word', w0);
  check('non-drawer cannot vote', !vr.success, vr);
  const rowVotes = (await pool.query("SELECT hard_votes FROM words WHERE language='en' AND word=$1", [w0])).rows[0].hard_votes;
  check('exactly 1 vote stored in DB', rowVotes === 1, rowVotes);
  // New Words
  const again = waitEv(drawer, 'choose_word');
  let nw = await emit(drawer, 'request_new_words');
  const second = await again;
  check('New Words gives a new set of 3', nw.success && second.words.length === 3 && second.newWordsAvailable === false);
  const overlap = second.words.filter(w => first.words.some(f => f.word === w.word));
  check('new set shares no word with the previous set', overlap.length === 0, overlap);
  nw = await emit(drawer, 'request_new_words');
  check('second New Words request in same turn refused', !nw.success, nw);
  // custom-less choose
  const gs = waitEv(guesser, 'start_guessing'), ds = waitEv(drawer, 'start_drawing');
  drawer.emit('choose_word', first.words[1].word);
  await sleep(300);
  check('choosing a word that is no longer offered is ignored', (await Promise.race([ds.then(() => 'started'), sleep(400).then(() => 'none')])) === 'none');
  drawer.emit('choose_word', second.words[0].word);
  const [sg, sd] = await Promise.all([gs, ds]);
  check('guesser gets English letter hint', /letters?$/.test(sg.letterCount) && /^[_ -]+$/.test(sg.hintMask.replace(/\s/g, '')), sg);
  const secret = sd.word;
  const msgs = []; guesser.on('system_message', m => msgs.push(m));
  guesser.emit('chat_message', secret.toUpperCase());
  await sleep(400);
  check('UPPERCASE guess accepted (case-insensitive)', msgs.some(m => m.type === 'correct_guess'), msgs);
  await sleep(300);
  const stat = (await wordStore.flushStats(), (await pool.query("SELECT offered_count, selected_count, guessed_count FROM words WHERE language='en' AND word=$1", [secret])).rows[0]);
  const turnEnd = await waitEv(drawer, 'turn_ended', 12000);
  await sleep(200); await wordStore.flushStats();
  const stat2 = (await pool.query("SELECT offered_count, selected_count, guessed_count FROM words WHERE language='en' AND word=$1", [secret])).rows[0];
  check('statistics recorded: offered>=1, selected=1, guessed=1', stat2.offered_count >= 1 && stat2.selected_count === 1 && stat2.guessed_count === 1, stat2);
  H.disconnect(); G.disconnect();

  console.log('\n[7] English answer matching in a custom-word room');
  const H2 = await connect('en'), G2 = await connect('en');
  const c2 = await emit(H2, 'create_private', { nickname: 'H', lang: 'en', clientId: 'hhhhhhhh2' });
  await emit(G2, 'join_room', { roomId: c2.roomId, nickname: 'G', lang: 'en', clientId: 'gggggggg2' });
  const us = await emit(H2, 'update_settings', { customWordsOnly: true, customWords: ['ice cream', 'ice cream', 'ice cream'] });
  const cH = waitEv(H2, 'choose_word').catch(() => null), cG = waitEv(G2, 'choose_word').catch(() => null);
  await emit(H2, 'start_game');
  const cc = await Promise.all([cH, cG]); const dr = cc[0] ? H2 : G2; const gu = cc[0] ? G2 : H2;
  const sdw = waitEv(dr, 'start_drawing');
  dr.emit('choose_word', 'ice cream'); await sdw;
  const ms = []; gu.on('system_message', m => ms.push(m));
  gu.emit('chat_message', 'ice cream cones'); await sleep(250);
  check('wrong answer not accepted', !ms.some(m => m.type === 'correct_guess'));
  gu.emit('chat_message', 'icecream'); await sleep(300);
  check('"icecream" (no space) accepted for "ice cream"', ms.some(m => m.type === 'correct_guess'), ms);
  H2.disconnect(); G2.disconnect();

  console.log('\n[8] Feedback + screenshot + spam protection');
  const fb = (body, id) => http('POST', '/api/feedback', body, { headers: { Cookie: 'bsid=' + id } });
  const f1 = bid();
  r = await fb({ name: 'Tester', message: 'No contact info', elapsed: 5000 }, f1);
  check('feedback without contact info accepted', r.status === 200 && r.json.ok, r.json);
  r = await fb({ name: '', message: 'hi', elapsed: 5000 }, bid());
  check('missing name rejected', r.status === 400, r.json);
  r = await fb({ name: 'A', message: 'x'.repeat(2100), elapsed: 5000 }, bid());
  check('message over 2000 chars rejected', r.status === 400);
  r = await fb({ name: 'A', message: 'hello', email: 'not-an-email', elapsed: 5000 }, bid());
  check('invalid email rejected', r.status === 400);
  r = await fb({ name: 'A', message: 'hello there', phone: '+8801712345678', email: 'a@b.com', elapsed: 5000 }, bid());
  check('email + phone accepted', r.status === 200);
  r = await fb({ name: 'Bot', message: 'spam spam', website: 'http://x', elapsed: 5000 }, bid());
  check('honeypot filled -> rejected', r.status === 400);
  r = await fb({ name: 'Bot', message: 'spam spam', elapsed: 100 }, bid());
  check('instant submission rejected', r.status === 400);
  const png = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: { r: 200, g: 50, b: 50 } } }).png().toBuffer();
  const fs = bid();
  r = await fb({ name: 'Pic', message: 'with screenshot', screenshot: 'data:image/png;base64,' + png.toString('base64'), elapsed: 5000 }, fs);
  check('valid PNG screenshot accepted', r.status === 200, r.json);
  const row = (await pool.query("SELECT screenshot, screenshot_mime FROM feedback WHERE name='Pic'")).rows[0];
  check('stored screenshot is re-encoded JPEG <= 500KB', row.screenshot_mime === 'image/jpeg' && row.screenshot.length <= 500 * 1024 && row.screenshot[0] === 0xFF, row.screenshot.length);
  const meta = await sharp(row.screenshot).metadata();
  check('screenshot resized to max 1280px', Math.max(meta.width, meta.height) <= 1280, meta);
  r = await fb({ name: 'Evil', message: 'fake image', screenshot: 'data:image/png;base64,' + Buffer.from('<?php echo 1; ?> not an image at all').toString('base64'), elapsed: 5000 }, bid());
  check('non-image bytes labelled as PNG rejected', r.status === 400, r.json);
  r = await fb({ name: 'Evil', message: 'svg', screenshot: 'data:image/svg+xml;base64,' + Buffer.from('<svg onload=alert(1)/>').toString('base64'), elapsed: 5000 }, bid());
  check('SVG / unsupported type rejected', r.status === 400);
  const big = crypto.randomBytes(2.2 * 1024 * 1024); big[0] = 0xFF; big[1] = 0xD8; big[2] = 0xFF;
  r = await fb({ name: 'Big', message: 'too big', screenshot: 'data:image/jpeg;base64,' + big.toString('base64'), elapsed: 5000 }, bid());
  check('image over 2 MB rejected (413)', r.status === 413, r.status);
  // rate limit: f1 already used 1; fs used 1 -> make 3 for fresh browser
  const fr = bid();
  const rr = [];
  for (let i = 0; i < 4; i++) rr.push((await fb({ name: 'Rate', message: 'rate test ' + i, elapsed: 5000 }, fr)).status);
  check('4th feedback within an hour from one browser blocked (429)', rr.join() === '200,200,200,429', rr);
  // admin inbox
  r = await admin('GET', '/feedback');
  check('feedback appears in admin inbox', r.json.total >= 6 && r.json.items.some(i => i.name === 'Pic' && i.has_screenshot), r.json.total);
  const pic = r.json.items.find(i => i.name === 'Pic');
  const ss = await http('GET', `/api/admin/feedback/${pic.id}/screenshot`, undefined, { cookie: adminCookie, raw: true });
  check('admin can view screenshot with safe headers', ss.status === 200 && ss.headers.get('content-type') === 'image/jpeg' && ss.headers.get('x-content-type-options') === 'nosniff');
  const ssAnon = await http('GET', `/api/admin/feedback/${pic.id}/screenshot`, undefined, { raw: true });
  check('screenshot NOT visible without login', ssAnon.status === 401);
  r = await admin('PATCH', '/feedback/' + pic.id, { status: 'done' });
  r = await admin('GET', '/feedback?status=done');
  check('mark as done', r.json.items.some(i => i.id === pic.id));
  r = await admin('DELETE', '/feedback/' + pic.id);
  check('delete feedback', r.json.ok === true);
  check('deleted feedback gone', (await pool.query('SELECT 1 FROM feedback WHERE id=$1', [pic.id])).rowCount === 0);

  console.log('\n[9] Announcements');
  r = await admin('POST', '/announcements', { text_bn: 'নতুন ফিচার!', text_en: 'New feature!', active: false });
  const aid = r.json.id;
  check('create announcement (unpublished)', !!aid);
  check('unpublished announcement not shown on homepage', (await http('GET', '/api/announcements')).json.announcement === null);
  await admin('POST', `/announcements/${aid}/publish`, { active: true });
  let pub = (await http('GET', '/api/announcements')).json.announcement;
  check('published announcement shown', pub && pub.text_en === 'New feature!' && pub.text_bn === 'নতুন ফিচার!', pub);
  await admin('PUT', '/announcements/' + aid, { text_bn: 'বদলানো', text_en: 'Edited', active: true });
  pub = (await http('GET', '/api/announcements')).json.announcement;
  check('edit reflected immediately', pub.text_en === 'Edited');
  await admin('POST', `/announcements/${aid}/publish`, { active: false });
  check('unpublish hides it', (await http('GET', '/api/announcements')).json.announcement === null);
  await admin('DELETE', '/announcements/' + aid);
  check('delete announcement', (await pool.query('SELECT 1 FROM announcements WHERE id=$1', [aid])).rowCount === 0);

  console.log('\n[10] Password change + logout');
  r = await admin('POST', '/password', { current: 'nope', next: 'newpassword123' });
  check('password change needs correct current password', r.status === 401);
  r = await admin('POST', '/password', { current: 'test-admin-pass', next: 'short' });
  check('weak new password rejected', r.status === 400);
  r = await admin('POST', '/password', { current: 'test-admin-pass', next: 'newpassword123' });
  check('password changed', r.status === 200);
  const stored = (await pool.query("SELECT value FROM app_settings WHERE key='admin_password'")).rows[0].value;
  check('stored as salted hash, never plain text', stored.hash && stored.salt && !JSON.stringify(stored).includes('newpassword123'));
  r = await http('POST', '/api/admin/login', { password: 'test-admin-pass' });
  check('old (env) password no longer works', r.status === 401);
  r = await http('POST', '/api/admin/login', { password: 'newpassword123' }, { raw: true });
  check('new password works', r.status === 200);
  await admin('POST', '/logout');
  r = await admin('GET', '/overview');
  check('after logout the session is dead', r.status === 401);
  // lockout
  let last; for (let i = 0; i < 6; i++) last = (await http('POST', '/api/admin/login', { password: 'bad' + i })).status;
  check('brute force locked out (429)', last === 429, last);

  console.log('\n[11] Activity + overview');
  const act = (await pool.query("SELECT type FROM activity_log")).rows.map(x => x.type);
  check('activity log has word_hidden + feedback_new', act.includes('word_hidden') && act.includes('feedback_new'), act);
  const gm = (await pool.query('SELECT count(*)::int n FROM games')).rows[0].n;
  check('games are recorded', gm >= 2, gm);

  console.log(`\n==== ${passed} passed, ${failed} failed ====`);
  await pool.end();
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error('TEST CRASH:', e); process.exit(1); });
