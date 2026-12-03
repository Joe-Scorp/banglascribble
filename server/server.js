// server/server.js
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const { Server } = require('socket.io');

const config = require('./config');
const db = require('./db');
const wordStore = require('./services/WordStore');
const identity = require('./services/identity');
const { t, normLang } = require('./i18n');
const RoomManager = require('./game/RoomManager');
const adminRoutes = require('./admin/routes');
const publicRoutes = require('./routes/public');

const app = express();
const server = http.createServer(app);
app.set('trust proxy', 1); // Render sits behind a proxy: needed for real client IPs and https detection
app.disable('x-powered-by');

// Basic security headers for every response
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  next();
});
app.use(identity.middleware);

const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  pingInterval: 10000,
  pingTimeout: 5000
});
const roomManager = new RoomManager(io);

// ---- APIs (each router has its own body parser and limits) ----
app.use('/api/admin', adminRoutes(roomManager));
app.use('/api', publicRoutes(roomManager));
app.use(express.json({ limit: '100kb' }));

app.get('/api/info', cors(), (req, res) => {
  res.json({
    name: 'BanglaScribble',
    totalWords: wordStore.count('bn'),
    totalWordsEn: wordStore.count('en'),
    categories: wordStore.categories('bn'),
    categoriesEn: wordStore.categories('en'),
    activeRooms: roomManager.rooms.size,
    playersOnline: roomManager.socketToRoom.size,
    database: db.isReady() ? 'connected' : (db.isConfigured() ? 'unavailable' : 'not configured')
  });
});

// ---- Admin dashboard page (the login screen is part of it) ----
app.use('/admin', (req, res, next) => {
  res.set({
    'X-Robots-Tag': 'noindex, nofollow',
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  });
  next();
});
app.use(express.static(path.join(__dirname, '../public')));

// ---- Online counter ----
let lastOnlineCount = -1;
function broadcastOnlineCount() {
  const count = roomManager.socketToRoom.size;
  if (count !== lastOnlineCount) { lastOnlineCount = count; io.emit('online_count', count); }
}
setInterval(broadcastOnlineCount, 3000);

// ---- Sockets ----
const LANG_OF = (d) => normLang(d && d.lang);

io.on('connection', (socket) => {
  socket.data.lang = normLang(socket.handshake.auth && socket.handshake.auth.lang);
  // Anonymous browser id for vote de-duplication: cookie first, client id as a fallback
  const cookieId = identity.fromSocket(socket);
  const cid = (id) => cookieId || (typeof id === 'string' && id.length >= 8 ? 'c:' + id.slice(0, 64) : null);
  socket.data.browserId = cookieId;

  socket.emit('online_count', roomManager.socketToRoom.size);

  let lastChatTime = 0;
  let chatMsgCount = 0;

  const roomPayload = (result) => ({
    success: result.success,
    roomId: result.room.id,
    isHost: result.player.isHost,
    isPrivate: result.room.isPrivate,
    language: result.room.language,
    settings: result.room.settings,
    players: Array.from(result.room.players.values()).map(p => p.toPublicJSON())
  });
  const reply = (cb, v) => { if (typeof cb === 'function') cb(v); };

  socket.on('join_public', (data, callback) => {
    const lang = LANG_OF(data);
    try {
      socket.data.lang = lang;
      const { nickname, avatar, clientId } = data || {};
      const result = roomManager.joinOrCreatePublicRoom(socket, nickname, avatar, clientId, lang);
      if (!socket.data.browserId) socket.data.browserId = cid(clientId);
      reply(callback, roomPayload(result));
    } catch (err) {
      console.error('join_public error:', err);
      reply(callback, { success: false, error: t(lang, 'serverError') });
    }
  });

  socket.on('create_private', (data, callback) => {
    const lang = LANG_OF(data);
    try {
      socket.data.lang = lang;
      const { nickname, avatar, settings, clientId } = data || {};
      const result = roomManager.createPrivateRoom(socket, nickname, avatar, settings || {}, clientId, lang);
      if (!socket.data.browserId) socket.data.browserId = cid(clientId);
      reply(callback, roomPayload(result));
    } catch (err) {
      console.error('create_private error:', err);
      reply(callback, { success: false, error: t(lang, 'createRoomFail') });
    }
  });

  socket.on('join_room', (data, callback) => {
    const lang = LANG_OF(data);
    try {
      const { roomId, nickname, avatar, clientId } = data || {};
      const result = roomManager.joinRoom(socket, roomId, nickname, avatar, clientId, lang);
      if (result.success) {
        socket.data.lang = result.room.language;
        if (!socket.data.browserId) socket.data.browserId = cid(clientId);
        reply(callback, roomPayload(result));
      } else {
        reply(callback, { success: false, error: result.error });
      }
    } catch (err) {
      console.error('join_room error:', err);
      reply(callback, { success: false, error: t(lang, 'joinRoomFail') });
    }
  });

  socket.on('start_game', (callback) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (!room) return reply(callback, { success: false, error: t(socket.data.lang, 'roomNotFound') });
    reply(callback, room.startGame(socket.id));
  });

  socket.on('choose_word', (wordText) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && typeof wordText === 'string') room.selectWord(socket.id, wordText);
  });

  // Drawer asks for another set of three words (once per turn, enforced by the room)
  socket.on('request_new_words', (callback) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (!room) return reply(callback, { success: false, error: t(socket.data.lang, 'roomNotFound') });
    reply(callback, room.requestNewWords(socket.id));
  });

  // "Too difficult / don't know" vote. All checks happen here and in the room, never in the browser.
  socket.on('vote_hard_word', async (wordText, clientId, callback) => {
    if (typeof clientId === 'function') { callback = clientId; clientId = null; }
    const room = roomManager.getRoomBySocket(socket.id);
    if (!room || typeof wordText !== 'string') return reply(callback, { success: false, error: t(socket.data.lang, 'invalidRequest') });
    const voter = socket.data.browserId || cid(clientId);
    if (!voter) return reply(callback, { success: false, error: room.t('voteInvalid') });
    try { reply(callback, await room.voteHardWord(socket.id, wordText, voter)); }
    catch (e) { console.error('vote error:', e); reply(callback, { success: false, error: room.t('voteUnavailable') }); }
  });

  socket.on('draw_stroke', (d) => { const r = roomManager.getRoomBySocket(socket.id); if (r) r.handleDrawStroke(socket.id, d); });
  socket.on('canvas_clear', () => { const r = roomManager.getRoomBySocket(socket.id); if (r) r.handleCanvasClear(socket.id); });
  socket.on('canvas_fill', (d) => { const r = roomManager.getRoomBySocket(socket.id); if (r) r.handleCanvasFill(socket.id, d); });
  socket.on('canvas_undo', () => { const r = roomManager.getRoomBySocket(socket.id); if (r) r.handleCanvasUndo(socket.id); });
  socket.on('canvas_redo', () => { const r = roomManager.getRoomBySocket(socket.id); if (r) r.handleCanvasRedo(socket.id); });
  socket.on('react_drawing', (type) => {
    const r = roomManager.getRoomBySocket(socket.id);
    if (r && typeof type === 'string') r.handleReaction(socket.id, type);
  });

  socket.on('chat_message', (msgText) => {
    const now = Date.now();
    if (now - lastChatTime < 2000) {
      chatMsgCount++;
      if (chatMsgCount > 5) {
        socket.emit('system_message', { type: 'warning', text: t(socket.data.lang, 'slowDown') });
        return;
      }
    } else {
      chatMsgCount = 1;
      lastChatTime = now;
    }
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && typeof msgText === 'string') room.handleChatMessage(socket.id, msgText.slice(0, 200));
  });

  socket.on('update_settings', (settings, callback) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) reply(callback, room.updateSettings(socket.id, settings || {}));
  });

  socket.on('vote_kick', (targetId, callback) => {
    reply(callback, typeof targetId === 'string' ? roomManager.voteKick(socket, targetId) : { success: false, error: t(socket.data.lang, 'invalidRequest') });
  });
  socket.on('kick_player', (targetId, callback) => {
    reply(callback, typeof targetId === 'string' ? roomManager.hostKick(socket, targetId) : { success: false, error: t(socket.data.lang, 'invalidRequest') });
  });

  socket.on('disconnect', () => { roomManager.leaveCurrentRoom(socket.id); });
});

// ---- Start ----
async function start() {
  await wordStore.init();   // starts instantly from the seed files
  db.init().catch(e => console.error('[db] init error:', e)); // database connects in the background
  server.listen(config.PORT, () => {
    console.log('===============================================');
    console.log(`  BanglaScribble server running on port ${config.PORT}`);
    console.log(`  Words loaded: ${wordStore.count('bn')} Bengali, ${wordStore.count('en')} English (seed)`);
    console.log(`  Database: ${db.isConfigured() ? 'connecting...' : 'not configured (read-only seed mode)'}`);
    console.log('===============================================');
  });
}

async function shutdown() {
  try { await wordStore.flushStats(); } catch (e) { /* ignore */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

if (require.main === module) start();
module.exports = { app, server, io, roomManager, start };
