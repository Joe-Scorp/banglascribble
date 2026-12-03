// server/game/RoomManager.js
const { Room, ROOM_STATES } = require('./Room');
const Player = require('./Player');
const { t, normLang } = require('../i18n');

class RoomManager {
  constructor(io) {
    this.io = io;
    this.rooms = new Map(); // roomId -> Room
    this.socketToRoom = new Map(); // socketId -> roomId
  }

  generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    do {
      code = '';
      for (let i = 0; i < 6; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
      }
    } while (this.rooms.has(code));
    return code;
  }

  // Used by the website to switch language BEFORE joining (room links)
  getRoomInfo(code) {
    const room = this.rooms.get(String(code || '').trim().toUpperCase());
    if (!room) return { exists: false };
    return { exists: true, language: room.language, isPrivate: room.isPrivate };
  }

  getStats() {
    const s = { rooms: this.rooms.size, byLanguage: { bn: { rooms: 0, players: 0 }, en: { rooms: 0, players: 0 } }, list: [] };
    for (const r of this.rooms.values()) {
      s.byLanguage[r.language].rooms++;
      s.byLanguage[r.language].players += r.players.size;
      s.list.push({ id: r.id, language: r.language, isPrivate: r.isPrivate, players: r.players.size, state: r.state, round: r.currentRound, totalRounds: r.settings.rounds, ageMin: Math.round((Date.now() - r.createdAt) / 60000) });
    }
    return s;
  }

  createPrivateRoom(hostSocket, nickname, avatar, settings = {}, clientId = '', lang = 'bn') {
    this.leaveCurrentRoom(hostSocket.id);
    lang = normLang((settings && settings.language) || lang);

    const roomId = this.generateRoomCode();
    const room = new Room(roomId, true, this.io, lang);

    if (settings.rounds) room.settings.rounds = settings.rounds;
    if (settings.drawTime) room.settings.drawTime = settings.drawTime;

    const hostPlayer = new Player(hostSocket.id, nickname, avatar, clientId, lang);
    room.addPlayer(hostPlayer);

    this.rooms.set(roomId, room);
    this.socketToRoom.set(hostSocket.id, roomId);
    hostSocket.join(roomId);

    return { success: true, room, player: hostPlayer };
  }

  joinRoom(socket, roomId, nickname, avatar, clientId = '', lang = 'bn') {
    this.leaveCurrentRoom(socket.id);

    const upperRoomId = (roomId || '').trim().toUpperCase();
    const room = this.rooms.get(upperRoomId);

    if (!room) {
      return { success: false, error: t(lang, 'roomNotFoundCode') };
    }

    if (room.getPlayerCount() >= room.settings.maxPlayers) {
      return { success: false, error: t(room.language, 'roomFull') };
    }

    if (room.isBanned(clientId)) {
      return { success: false, error: t(room.language, 'banned') };
    }

    const player = new Player(socket.id, nickname, avatar, clientId, room.language);
    room.addPlayer(player);

    this.socketToRoom.set(socket.id, upperRoomId);
    socket.join(upperRoomId);

    return { success: true, room, player };
  }

  joinOrCreatePublicRoom(socket, nickname, avatar, clientId = '', lang = 'bn') {
    this.leaveCurrentRoom(socket.id);
    lang = normLang(lang);

    let targetRoom = null;

    // Someone who left a running game by mistake goes back to that same room (and gets their score back)
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.language === lang && room.state !== ROOM_STATES.LOBBY && room.state !== ROOM_STATES.GAME_OVER &&
          room.hasSavedScore(clientId) && !room.isBanned(clientId) &&
          room.getPlayerCount() < room.settings.maxPlayers) {
        targetRoom = room;
        break;
      }
    }

    // Look for an existing public room in LOBBY with space
    if (!targetRoom) {
      for (const room of this.rooms.values()) {
        if (!room.isPrivate && room.language === lang && !room.isBanned(clientId) && room.getPlayerCount() < room.settings.maxPlayers && room.state === ROOM_STATES.LOBBY) {
          targetRoom = room;
          break;
        }
      }
    }

    // If no open lobby room, find one in progress that has room for more players
    if (!targetRoom) {
      for (const room of this.rooms.values()) {
        if (!room.isPrivate && room.language === lang && !room.isBanned(clientId) && room.getPlayerCount() < room.settings.maxPlayers && room.state !== ROOM_STATES.GAME_OVER) {
          targetRoom = room;
          break;
        }
      }
    }

    // If still none, create a new public room
    if (!targetRoom) {
      const roomId = 'PUB-' + this.generateRoomCode().slice(0, 4);
      targetRoom = new Room(roomId, false, this.io, lang);
      this.rooms.set(roomId, targetRoom);
    }

    const player = new Player(socket.id, nickname, avatar, clientId, lang);
    targetRoom.addPlayer(player);

    this.socketToRoom.set(socket.id, targetRoom.id);
    socket.join(targetRoom.id);

    // If public room now has 2+ players and is in lobby, auto-start countdown
    if (!targetRoom.isPrivate && targetRoom.state === ROOM_STATES.LOBBY && targetRoom.getPlayerCount() >= 2) {
      this.schedulePublicAutoStart(targetRoom);
    }

    return { success: true, room: targetRoom, player };
  }

  schedulePublicAutoStart(room) {
    if (room.autoStartTimer) return;
    
    room.broadcast('system_message', {
      type: 'info',
      text: room.t('autoStart')
    });

    room.autoStartTimer = setTimeout(() => {
      room.autoStartTimer = null;
      if (room.state === ROOM_STATES.LOBBY && room.getPlayerCount() >= 2) {
        const firstPlayer = room.players.values().next().value;
        if (firstPlayer) {
          room.startGame(firstPlayer.id);
        }
      }
    }, 5000);
  }

  // --- Kicking ---

  // Public rooms: players vote. A majority of the other players must agree.
  voteKick(socket, targetId) {
    const room = this.getRoomBySocket(socket.id);
    if (!room) return { success: false, error: t(socket.data.lang, 'roomNotFound') };
    if (room.isPrivate) {
      return { success: false, error: room.t('privateHostOnlyKick') };
    }

    const voter = room.players.get(socket.id);
    const target = room.players.get(targetId);
    if (!voter || !target) return { success: false, error: room.t('playerNotFound') };
    if (targetId === socket.id) return { success: false, error: room.t('cannotKickSelf') };
    if (room.players.size < 3) {
      return { success: false, error: room.t('kickNeed3') };
    }

    if (!room.kickVotes) room.kickVotes = new Map();
    let voters = room.kickVotes.get(targetId);
    if (!voters) {
      voters = new Set();
      room.kickVotes.set(targetId, voters);
    }
    if (voters.has(socket.id)) {
      return { success: false, error: room.t('alreadyKickVoted') };
    }
    voters.add(socket.id);

    const count = Array.from(voters).filter(id => id !== targetId && room.players.has(id)).length;
    const required = Math.floor((room.players.size - 1) / 2) + 1; // majority of the other players

    room.broadcast('system_message', {
      type: 'warning',
      text: room.t('kickVoteMsg', { voter: voter.nickname, target: target.nickname, count, required })
    });

    if (count >= required) {
      this.kickPlayer(room, targetId);
    }
    return { success: true, votes: count, required };
  }

  // Private rooms: only the host can kick, instantly.
  hostKick(socket, targetId) {
    const room = this.getRoomBySocket(socket.id);
    if (!room) return { success: false, error: t(socket.data.lang, 'roomNotFound') };
    if (!room.isPrivate) {
      return { success: false, error: room.t('publicVoteKick') };
    }
    const requester = room.players.get(socket.id);
    if (!requester || !requester.isHost) {
      return { success: false, error: room.t('onlyHostKick') };
    }
    if (targetId === socket.id) return { success: false, error: room.t('cannotKickSelf') };
    if (!room.players.has(targetId)) return { success: false, error: room.t('playerNotFound') };

    this.kickPlayer(room, targetId);
    return { success: true };
  }

  kickPlayer(room, targetId) {
    const target = room.players.get(targetId);
    if (!target) return;

    const name = target.nickname;
    room.banClient(target.clientId);
    room.emitTo(targetId, 'kicked', { text: room.t('youWereKicked') });

    if (room.kickVotes) room.kickVotes.delete(targetId);
    const targetSocket = this.io.sockets.sockets.get(targetId);
    this.leaveCurrentRoom(targetId);
    if (targetSocket) targetSocket.leave(room.id);

    room.broadcast('system_message', {
      type: 'warning',
      text: room.t('playerKicked', { name })
    });
  }

  leaveCurrentRoom(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) return;

    const room = this.rooms.get(roomId);
    if (room) {
      room.removePlayer(socketId);
      // If room is now empty, delete room
      if (room.getPlayerCount() === 0) {
        room.clearAllTimers();
        room.clearGrace();
        if (room.autoStartTimer) clearTimeout(room.autoStartTimer);
        this.rooms.delete(roomId);
      }
    }

    this.socketToRoom.delete(socketId);
  }

  getRoomBySocket(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    return roomId ? this.rooms.get(roomId) : null;
  }
}

module.exports = RoomManager;
