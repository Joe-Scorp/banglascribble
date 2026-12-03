// server/game/Player.js

class Player {
  constructor(socketId, nickname, avatar = {}, clientId = '', lang = 'bn') {
    this.id = socketId;
    // Anonymous per-browser id, used only to stop a kicked player from instantly rejoining
    this.clientId = typeof clientId === 'string' ? clientId.slice(0, 64) : '';
    this.nickname = this.sanitizeNickname(nickname, lang);
    this.avatar = {
      color: avatar.color || '#3b82f6',
      eyes: avatar.eyes ?? 0,
      mouth: avatar.mouth ?? 0,
      accessory: avatar.accessory ?? 0
    };
    this.score = 0;
    this.turnScore = 0;
    this.hasGuessed = false;
    this.guessTime = null;
    this.isHost = false;
    this.isDrawing = false;
    this.connected = true;
    this.joinedAt = Date.now();
  }

  sanitizeNickname(name, lang) {
    const fallback = lang === 'en' ? 'Player' : 'খেলোয়াড়';
    if (!name || typeof name !== 'string') return fallback;
    const cleaned = name.trim().replace(/[<>"/\\&]/g, '');
    return cleaned.slice(0, 18) || fallback;
  }

  resetForTurn() {
    this.hasGuessed = false;
    this.turnScore = 0;
    this.guessTime = null;
    this.isDrawing = false;
  }

  resetForGame() {
    this.score = 0;
    this.resetForTurn();
  }

  toPublicJSON() {
    return {
      id: this.id,
      nickname: this.nickname,
      avatar: this.avatar,
      score: this.score,
      turnScore: this.turnScore,
      hasGuessed: this.hasGuessed,
      isHost: this.isHost,
      isDrawing: this.isDrawing,
      connected: this.connected
    };
  }
}

module.exports = Player;
