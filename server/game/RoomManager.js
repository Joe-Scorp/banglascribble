// server/game/RoomManager.js
const { Room, ROOM_STATES } = require('./Room');
const Player = require('./Player');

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

  createPrivateRoom(hostSocket, nickname, avatar, settings = {}) {
    this.leaveCurrentRoom(hostSocket.id);

    const roomId = this.generateRoomCode();
    const room = new Room(roomId, true, this.io);

    if (settings.rounds) room.settings.rounds = settings.rounds;
    if (settings.drawTime) room.settings.drawTime = settings.drawTime;

    const hostPlayer = new Player(hostSocket.id, nickname, avatar);
    room.addPlayer(hostPlayer);

    this.rooms.set(roomId, room);
    this.socketToRoom.set(hostSocket.id, roomId);
    hostSocket.join(roomId);

    return { success: true, room, player: hostPlayer };
  }

  joinRoom(socket, roomId, nickname, avatar) {
    this.leaveCurrentRoom(socket.id);

    const upperRoomId = (roomId || '').trim().toUpperCase();
    const room = this.rooms.get(upperRoomId);

    if (!room) {
      return { success: false, error: 'রুমটি পাওয়া যায়নি। রুম কোডটি পুনরায় যাচাই করুন।' };
    }

    if (room.getPlayerCount() >= room.settings.maxPlayers) {
      return { success: false, error: 'রুমটি পরিপূর্ণ হয়ে গেছে।' };
    }

    const player = new Player(socket.id, nickname, avatar);
    room.addPlayer(player);

    this.socketToRoom.set(socket.id, upperRoomId);
    socket.join(upperRoomId);

    return { success: true, room, player };
  }

  joinOrCreatePublicRoom(socket, nickname, avatar) {
    this.leaveCurrentRoom(socket.id);

    // Look for an existing public room in LOBBY with space
    let targetRoom = null;
    for (const room of this.rooms.values()) {
      if (!room.isPrivate && room.getPlayerCount() < room.settings.maxPlayers && room.state === ROOM_STATES.LOBBY) {
        targetRoom = room;
        break;
      }
    }

    // If no open lobby room, find one in progress that has room for more players
    if (!targetRoom) {
      for (const room of this.rooms.values()) {
        if (!room.isPrivate && room.getPlayerCount() < room.settings.maxPlayers && room.state !== ROOM_STATES.GAME_OVER) {
          targetRoom = room;
          break;
        }
      }
    }

    // If still none, create a new public room
    if (!targetRoom) {
      const roomId = 'PUB-' + this.generateRoomCode().slice(0, 4);
      targetRoom = new Room(roomId, false, this.io);
      this.rooms.set(roomId, targetRoom);
    }

    const player = new Player(socket.id, nickname, avatar);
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
      text: 'খেলা শুরু হতে যাচ্ছে ৫ সেকেন্ডের মধ্যে...'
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

  leaveCurrentRoom(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) return;

    const room = this.rooms.get(roomId);
    if (room) {
      room.removePlayer(socketId);
      // If room is now empty, delete room
      if (room.getPlayerCount() === 0) {
        room.clearAllTimers();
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
