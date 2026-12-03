// test/fallbackTest.js - the server with NO database: game must work, writes must fail honestly.
//   node test/fallbackTest.js
const { spawn } = require('child_process');
const { io: Client } = require('socket.io-client');
const path = require('path');
let passed = 0, failed = 0;
const check = (n, c, x) => { if (c) { passed++; console.log('  ✓', n); } else { failed++; console.log('  ✗ FAIL:', n, x !== undefined ? JSON.stringify(x) : ''); } };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const emit = (s, ev, ...a) => new Promise(r => s.emit(ev, ...a, r));
const waitEv = (s, ev, ms = 8000) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('timeout ' + ev)), ms); s.once(ev, d => { clearTimeout(t); res(d); }); });

(async () => {
  const env = { ...process.env, PORT: '3401', ADMIN_PASSWORD: 'fallback-pass' }; delete env.DATABASE_URL;
  const srv = spawn('node', [path.join(__dirname, '../server/server.js')], { env, stdio: 'ignore' });
  await sleep(2500);
  const B = 'http://localhost:3401';
  try {
    const info = await (await fetch(B + '/api/info')).json();
    check('server runs with no database', info.database === 'not configured' && info.totalWords > 2000 && info.totalWordsEn > 1500, info);
    check('announcements endpoint degrades gracefully', (await (await fetch(B + '/api/announcements')).json()).announcement === null);

    const A = Client(B, { reconnection: false, auth: { lang: 'en' } }), G = Client(B, { reconnection: false, auth: { lang: 'en' } });
    await Promise.all([new Promise(r => A.on('connect', r)), new Promise(r => G.on('connect', r))]);
    const c = await emit(A, 'create_private', { nickname: 'A', lang: 'en', clientId: 'fallbackA1', settings: { language: 'en' } });
    await emit(G, 'join_room', { roomId: c.roomId, nickname: 'G', lang: 'en', clientId: 'fallbackG1' });
    const chA = waitEv(A, 'choose_word').then(d => ({ d, s: A, id: 'fallbackA1' })).catch(() => null);
    const chG = waitEv(G, 'choose_word').then(d => ({ d, s: G, id: 'fallbackG1' })).catch(() => null);
    await emit(A, 'start_game');
    const got = (await Promise.all([chA, chG])).find(Boolean);
    check('English game plays from the built-in word list', got.d.words.length === 3 && /^[a-z' -]+$/.test(got.d.words[0].word), got.d.words);
    // the drawer votes: must be refused (no DB), never silently "accepted"
    const vr = await emit(got.s, 'vote_hard_word', got.d.words[0].word, got.id);
    check('hard-word vote is refused with a clear error when DB is down', vr.success === false && !!vr.error, vr);
    A.disconnect(); G.disconnect();

    let r = await fetch(B + '/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'fallback-pass' }) });
    check('admin can still log in with the env password', r.status === 200);
    const cookie = r.headers.getSetCookie().find(x => x.startsWith('bs_admin=')).split(';')[0];
    const adm = (m, u, b) => fetch(B + '/api/admin' + u, { method: m, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'bsadmin', Cookie: cookie }, body: b ? JSON.stringify(b) : undefined });
    r = await adm('POST', '/words', { language: 'en', word: 'tester' });
    check('adding a word fails with 503 + clear message (not a fake success)', r.status === 503 && /not available|Nothing was saved/i.test((await r.json()).error));
    r = await adm('GET', '/overview'); const ov = await r.json();
    check('dashboard overview still loads and reports DB down', r.status === 200 && ov.db.ready === false);
    r = await fetch(B + '/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x', message: 'hello there', elapsed: 5000 }) });
    check('feedback submission returns 503 (not silently dropped)', r.status === 503);
    r = await adm('POST', '/password', { current: 'fallback-pass', next: 'another-pass-1' });
    check('password change refused without DB', r.status === 503);
  } finally { srv.kill(); }
  console.log(`\n==== ${passed} passed, ${failed} failed ====`);
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
