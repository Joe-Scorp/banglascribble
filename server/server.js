// server/server.js
const express = require('express');
const http = require('http');
const path = require('path');
const cors = require('cors');
const { Server } = require('socket.io');

const RoomManager = require('./game/RoomManager');
const wordData = require('./data/words.json');

const app = express();
const server = http.createServer(app);

// Enable CORS and JSON parsing
app.use(cors());
app.use(express.json());

// Serve static assets from public directory
app.use(express.static(path.join(__dirname, '../public')));

// Socket.io initialization with CORS
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  },
  pingInterval: 10000,
  pingTimeout: 5000
});

const roomManager = new RoomManager(io);

// Health check and stats API
app.get('/api/info', (req, res) => {
  res.json({
    name: 'BanglaScribble',
    totalWords: wordData.total,
    categories: wordData.categories,
    activeRooms: roomManager.rooms.size,
    playersOnline: roomManager.socketToRoom.size
  });
});

// Live count of players currently inside any room (public or private)
let lastOnlineCount = -1;
function broadcastOnlineCount() {
  const count = roomManager.socketToRoom.size;
  if (count !== lastOnlineCount) {
    lastOnlineCount = count;
    io.emit('online_count', count);
  }
}
setInterval(broadcastOnlineCount, 3000);

// Socket event routing
io.on('connection', (socket) => {
  // Tell the newly connected visitor how many players are playing right now
  socket.emit('online_count', roomManager.socketToRoom.size);

  // Rate limiting helper
  let lastChatTime = 0;
  let chatMsgCount = 0;

  // 1. Join Public Matchmaking
  socket.on('join_public', (data, callback) => {
    try {
      const { nickname, avatar, clientId } = data || {};
      const result = roomManager.joinOrCreatePublicRoom(socket, nickname, avatar, clientId);
      if (typeof callback === 'function') {
        callback({
          success: result.success,
          roomId: result.room.id,
          isHost: result.player.isHost,
          isPrivate: result.room.isPrivate,
          settings: result.room.settings,
          players: Array.from(result.room.players.values()).map(p => p.toPublicJSON())
        });
      }
    } catch (err) {
      console.error('join_public error:', err);
      if (typeof callback === 'function') callback({ success: false, error: 'সার্ভার সমস্যা হয়েছে।' });
    }
  });

  // 2. Create Private Room
  socket.on('create_private', (data, callback) => {
    try {
      const { nickname, avatar, settings, clientId } = data || {};
      const result = roomManager.createPrivateRoom(socket, nickname, avatar, settings, clientId);
      if (typeof callback === 'function') {
        callback({
          success: result.success,
          roomId: result.room.id,
          isHost: result.player.isHost,
          isPrivate: result.room.isPrivate,
          settings: result.room.settings,
          players: Array.from(result.room.players.values()).map(p => p.toPublicJSON())
        });
      }
    } catch (err) {
      console.error('create_private error:', err);
      if (typeof callback === 'function') callback({ success: false, error: 'রুম তৈরি করা সম্ভব হয়নি।' });
    }
  });

  // 3. Join Room with Code
  socket.on('join_room', (data, callback) => {
    try {
      const { roomId, nickname, avatar, clientId } = data || {};
      const result = roomManager.joinRoom(socket, roomId, nickname, avatar, clientId);
      if (result.success) {
        if (typeof callback === 'function') {
          callback({
            success: true,
            roomId: result.room.id,
            isHost: result.player.isHost,
            isPrivate: result.room.isPrivate,
            settings: result.room.settings,
            players: Array.from(result.room.players.values()).map(p => p.toPublicJSON())
          });
        }
      } else {
        if (typeof callback === 'function') callback({ success: false, error: result.error });
      }
    } catch (err) {
      console.error('join_room error:', err);
      if (typeof callback === 'function') callback({ success: false, error: 'রুমে প্রবেশ করা সম্ভব হয়নি।' });
    }
  });

  // 4. Start Game (Host only or private room)
  socket.on('start_game', (callback) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (!room) {
      if (typeof callback === 'function') callback({ success: false, error: 'রুম পাওয়া যায়নি।' });
      return;
    }
    const result = room.startGame(socket.id);
    if (typeof callback === 'function') callback(result);
  });

  // 5. Drawer Choose Word
  socket.on('choose_word', (wordText) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.selectWord(socket.id, wordText);
    }
  });

  // 6. Draw Stroke
  socket.on('draw_stroke', (strokeData) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.handleDrawStroke(socket.id, strokeData);
    }
  });

  // 7. Canvas Clear
  socket.on('canvas_clear', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.handleCanvasClear(socket.id);
    }
  });

  // 8. Canvas Fill (Bucket Tool)
  socket.on('canvas_fill', (fillData) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.handleCanvasFill(socket.id, fillData);
    }
  });

  // 9. Canvas Undo
  socket.on('canvas_undo', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.handleCanvasUndo(socket.id);
    }
  });

  // 9b. Canvas Redo (brings back the last undone drawing)
  socket.on('canvas_redo', () => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      room.handleCanvasRedo(socket.id);
    }
  });

  // 9c. Like / dislike the current drawing
  socket.on('react_drawing', (type) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room && typeof type === 'string') {
      room.handleReaction(socket.id, type);
    }
  });

  // 10. Chat Message / Guessing
  socket.on('chat_message', (msgText) => {
    const now = Date.now();
    // Simple anti-spam: max 5 messages per 2 seconds
    if (now - lastChatTime < 2000) {
      chatMsgCount++;
      if (chatMsgCount > 5) {
        socket.emit('system_message', {
          type: 'warning',
          text: 'একটু ধীরে বার্তা পাঠান!'
        });
        return;
      }
    } else {
      chatMsgCount = 1;
      lastChatTime = now;
    }

    const room = roomManager.getRoomBySocket(socket.id);
    if (room && typeof msgText === 'string') {
      room.handleChatMessage(socket.id, msgText);
    }
  });

  // 11. Update Room Settings
  socket.on('update_settings', (settings, callback) => {
    const room = roomManager.getRoomBySocket(socket.id);
    if (room) {
      const res = room.updateSettings(socket.id, settings);
      if (typeof callback === 'function') callback(res);
    }
  });

  // 11b. Kicking: vote kick (public rooms) and host kick (private rooms)
  socket.on('vote_kick', (targetId, callback) => {
    const res = typeof targetId === 'string'
      ? roomManager.voteKick(socket, targetId)
      : { success: false, error: 'অবৈধ অনুরোধ।' };
    if (typeof callback === 'function') callback(res);
  });

  socket.on('kick_player', (targetId, callback) => {
    const res = typeof targetId === 'string'
      ? roomManager.hostKick(socket, targetId)
      : { success: false, error: 'অবৈধ অনুরোধ।' };
    if (typeof callback === 'function') callback(res);
  });

  // 12. Disconnect
  socket.on('disconnect', () => {
    roomManager.leaveCurrentRoom(socket.id);
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`===============================================`);
  console.log(`  🎨 BanglaScribble Server running on port ${PORT}`);
  console.log(`  🌐 http://localhost:${PORT}`);
  console.log(`  📚 Loaded ${wordData.total} authentic Bengali words`);
  console.log(`===============================================`);
});
