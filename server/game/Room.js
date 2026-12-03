// server/game/Room.js
const langUtils = require('./langUtils');
const { getDeck } = require('./WordDeck');
const wordStore = require('../services/WordStore');
const stats = require('../services/stats');
const { t, normLang } = require('../i18n');

const ROOM_STATES = {
  LOBBY: 'LOBBY',
  SELECTING_WORD: 'SELECTING_WORD',
  DRAWING: 'DRAWING',
  TURN_END: 'TURN_END',
  GAME_OVER: 'GAME_OVER'
};

class Room {
  constructor(id, isPrivate = false, io, language = 'bn') {
    this.id = id;
    this.isPrivate = isPrivate;
    this.io = io;
    // Language is fixed for the whole life of the room: words, hints and messages all follow it.
    this.language = normLang(language);
    this.U = langUtils(this.language);
    this.newWordsUsed = false;   // "New Words" can be used once per drawing turn
    this.currentWordId = null;
    this.gameRecordId = null;
    this.players = new Map(); // socketId -> Player
    this.state = ROOM_STATES.LOBBY;

    // Room Settings
    this.settings = {
      maxPlayers: 8,
      rounds: 3,
      drawTime: 80, // seconds
      customWordsOnly: false,
      customWords: []
    };

    // Game lifecycle state
    this.currentRound = 1;
    this.drawerOrder = []; // array of player ids
    this.drawerIndex = -1;
    this.currentDrawerId = null;
    this.currentWord = null;
    this.currentCategory = null;
    this.wordChoices = [];
    this.revealedIndices = new Set();
    this.drawHistory = []; // synchronized strokes & actions

    // Turn tracking
    this.timeLeft = 0;
    this.turnTimer = null;
    this.hintTimers = [];
    this.correctGuesserCount = 0;
    this.turnStartTime = 0;

    // Scores of players who left in the middle of a game (kept until that game ends)
    this.savedScores = new Map(); // clientId -> { score, expires }
    this.graceTimer = null;       // waits a little before ending a game that has fewer than 2 players

    // Undo / redo and like-dislike state for the current drawing
    this.redoStack = [];
    this.reactions = new Map();   // socketId -> 'like' | 'dislike'

    this.createdAt = Date.now();
  }

  t(key, params) { return t(this.language, key, params); }

  // --- Broadcast Helpers ---
  broadcast(event, data) {
    this.io.to(this.id).emit(event, data);
  }

  emitTo(socketId, event, data) {
    this.io.to(socketId).emit(event, data);
  }

  // --- Player Management ---
  addPlayer(player) {
    if (this.players.size === 0) {
      player.isHost = true;
    }

    // Someone who left by mistake and came back gets their score back until the game ends
    let restoredScore = null;
    if (this.state !== ROOM_STATES.LOBBY && player.clientId) {
      const saved = this.savedScores.get(player.clientId);
      if (saved) {
        this.savedScores.delete(player.clientId);
        if (saved.expires > Date.now()) {
          player.score = saved.score;
          restoredScore = saved.score;
        }
      }
    }

    this.players.set(player.id, player);
    this.broadcastPlayerList();

    if (restoredScore !== null) {
      this.broadcast('system_message', {
        type: 'info',
        text: this.t('scoreRestored', { name: player.nickname, score: restoredScore })
      });
    }
    if (this.graceTimer && this.players.size >= 2) {
      this.clearGrace();
    }

    // If game in progress, send current game state to joining player
    if (this.state !== ROOM_STATES.LOBBY) {
      this.sendCurrentGameState(player.id);
    }

    return true;
  }

  removePlayer(socketId) {
    const player = this.players.get(socketId);
    if (!player) return;

    const wasHost = player.isHost;
    const wasDrawer = (this.currentDrawerId === socketId);

    // Remember the score so the player can come back to the same game
    if (this.state !== ROOM_STATES.LOBBY && player.clientId && player.score > 0) {
      this.savedScores.set(player.clientId, { score: player.score, expires: Date.now() + 15 * 60 * 1000 });
    }

    this.players.delete(socketId);
    this.drawerOrder = this.drawerOrder.filter(id => id !== socketId);

    // Forget any kick votes cast by or against the player who left
    if (this.kickVotes) {
      this.kickVotes.delete(socketId);
      this.kickVotes.forEach(voters => voters.delete(socketId));
    }

    // If host left, pass host to first available player
    if (wasHost && this.players.size > 0) {
      const nextHost = this.players.values().next().value;
      nextHost.isHost = true;
      this.broadcast('system_message', {
        type: 'host_change',
        text: this.t('newHost', { name: nextHost.nickname })
      });
    }

    this.broadcastPlayerList();

    // If not enough players left
    if (this.players.size < 2 && this.state !== ROOM_STATES.LOBBY) {
      // Do not end right away: give the other player 30 seconds to come back
      this.startGrace();
    }

    // If the active drawer left
    if (wasDrawer && (this.state === ROOM_STATES.DRAWING || this.state === ROOM_STATES.SELECTING_WORD)) {
      this.clearAllTimers();
      this.broadcast('system_message', {
        type: 'drawer_left',
        text: this.t('drawerLeft', { name: player.nickname })
      });
      this.endTurn(true);
    } else if (this.state === ROOM_STATES.DRAWING) {
      // Check if all remaining players have guessed
      this.checkAllGuessed();
    }
  }

  // --- Waiting for a player who left by mistake ---
  startGrace() {
    if (this.graceTimer) return;
    if (this.players.size > 0) {
      this.broadcast('system_message', {
        type: 'info',
        text: this.t('graceInfo')
      });
    }
    this.graceTimer = setTimeout(() => {
      this.graceTimer = null;
      if (this.players.size < 2 && this.state !== ROOM_STATES.LOBBY) {
        this.endGamePrematurely(this.t('lessThan2'));
      }
    }, 30000);
  }

  clearGrace() {
    if (this.graceTimer) {
      clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
  }

  hasSavedScore(clientId) {
    if (!clientId) return false;
    const saved = this.savedScores.get(clientId);
    return !!saved && saved.expires > Date.now();
  }

  // --- Kick bans (10 minutes, per browser id) ---
  banClient(clientId) {
    if (!clientId) return;
    if (!this.bans) this.bans = new Map();
    this.bans.set(clientId, Date.now() + 10 * 60 * 1000);
  }

  isBanned(clientId) {
    if (!clientId || !this.bans) return false;
    const until = this.bans.get(clientId);
    if (!until) return false;
    if (Date.now() > until) {
      this.bans.delete(clientId);
      return false;
    }
    return true;
  }

  getPlayer(socketId) {
    return this.players.get(socketId);
  }

  getPlayerCount() {
    return this.players.size;
  }

  broadcastPlayerList() {
    const list = Array.from(this.players.values()).map(p => p.toPublicJSON());
    this.broadcast('room_players', list);
  }

  sendCurrentGameState(socketId) {
    const player = this.players.get(socketId);
    if (!player) return;

    this.emitTo(socketId, 'game_sync', {
      state: this.state,
      currentRound: this.currentRound,
      totalRounds: this.settings.rounds,
      drawerId: this.currentDrawerId,
      drawerName: this.players.get(this.currentDrawerId)?.nickname || '',
      timeLeft: this.timeLeft,
      wordHint: this.getWordHintForPlayer(socketId),
      category: this.currentCategory,
      drawHistory: this.drawHistory,
      language: this.language
    });
  }

  // --- Game Lifecycle ---

  startGame(requestingPlayerId) {
    const player = this.players.get(requestingPlayerId);
    if (!player || (!player.isHost && this.isPrivate)) {
      return { success: false, error: this.t('onlyHostStart') };
    }

    if (this.players.size < 2) {
      return { success: false, error: this.t('need2Players') };
    }

    // Reset scores
    this.savedScores.clear();
    this.clearGrace();
    for (const p of this.players.values()) {
      p.resetForGame();
    }

    this.currentRound = 1;
    this.drawerOrder = Array.from(this.players.keys());
    // Shuffle drawer order
    this.drawerOrder.sort(() => Math.random() - 0.5);
    this.drawerIndex = -1;

    stats.gameStarted(this.language, this.isPrivate, this.players.size).then(id => { this.gameRecordId = id; });

    this.broadcast('game_started', {
      totalRounds: this.settings.rounds,
      players: Array.from(this.players.values()).map(p => p.toPublicJSON())
    });

    this.nextTurn();
    return { success: true };
  }

  nextTurn() {
    this.clearAllTimers();
    this.drawerIndex++;

    // Check if round is over
    if (this.drawerIndex >= this.drawerOrder.length) {
      this.drawerIndex = 0;
      this.currentRound++;

      if (this.currentRound > this.settings.rounds) {
        this.endGame();
        return;
      }
    }

    this.currentDrawerId = this.drawerOrder[this.drawerIndex];
    const drawer = this.players.get(this.currentDrawerId);

    // If player no longer exists, skip
    if (!drawer) {
      this.nextTurn();
      return;
    }

    // Reset player turn states
    for (const p of this.players.values()) {
      p.resetForTurn();
      if (p.id === this.currentDrawerId) {
        p.isDrawing = true;
      }
    }
    this.broadcastPlayerList();

    // Clear canvas history for new turn
    this.drawHistory = [];
    this.redoStack = [];
    this.reactions.clear();
    this.correctGuesserCount = 0;
    this.revealedIndices.clear();

    // Prepare 3 word choices
    this.newWordsUsed = false;
    this.currentWordId = null;
    this.wordChoices = this.pickThreeWords();
    if (!this.wordChoices.length) {
      // Safety net: never crash the server if a word list is empty
      console.error('[room] no words available for language', this.language);
      this.endGamePrematurely(this.t('noWords'));
      return;
    }
    wordStore.recordOffered(this.wordChoices);
    this.state = ROOM_STATES.SELECTING_WORD;
    this.timeLeft = 15;

    // Send word selection prompt to drawer
    this.emitTo(this.currentDrawerId, 'choose_word', {
      words: this.wordChoices,
      timeLimit: 15,
      newWordsAvailable: true
    });

    // Notify others
    this.broadcast('round_starting', {
      round: this.currentRound,
      totalRounds: this.settings.rounds,
      drawerId: this.currentDrawerId,
      drawerName: drawer.nickname,
      timeLimit: 15
    });

    // Word selection countdown
    this.turnTimer = setInterval(() => {
      this.timeLeft--;
      this.broadcast('timer_tick', { timeLeft: this.timeLeft, state: this.state });

      if (this.timeLeft <= 0) {
        clearInterval(this.turnTimer);
        // Timeout: pick random word
        const randomWord = this.wordChoices[Math.floor(Math.random() * this.wordChoices.length)];
        if (!randomWord) { this.endGamePrematurely(this.t('noWords')); return; }
        this.startDrawingTurn(randomWord.word, randomWord.category, randomWord.id);
      }
    }, 1000);
  }

  selectWord(socketId, wordText) {
    if (this.state !== ROOM_STATES.SELECTING_WORD || socketId !== this.currentDrawerId) {
      return false;
    }

    const chosen = this.wordChoices.find(w => w.word === wordText);
    // Only words that were really offered can be chosen
    if (!chosen) return false;

    this.clearAllTimers();
    this.startDrawingTurn(chosen.word, chosen.category, chosen.id);
    return true;
  }

  // Drawer asks for a fresh set of three words. Allowed once per turn.
  requestNewWords(socketId) {
    if (this.state !== ROOM_STATES.SELECTING_WORD || socketId !== this.currentDrawerId) {
      return { success: false, error: this.t('invalidRequest') };
    }
    if (this.newWordsUsed) return { success: false, error: this.t('newWordsUsed') };
    this.newWordsUsed = true;
    const previous = new Set(this.wordChoices.map(w => w.word));
    this.wordChoices = this.pickThreeWords(previous);
    wordStore.recordOffered(this.wordChoices);
    this.timeLeft = 15; // fresh 15 seconds to look at the new words
    this.broadcast('timer_tick', { timeLeft: this.timeLeft, state: this.state });
    this.emitTo(this.currentDrawerId, 'choose_word', { words: this.wordChoices, timeLimit: 15, newWordsAvailable: false });
    return { success: true };
  }

  // Drawer says one of the offered words is too hard / unknown. The backend checks that the word
  // is really one of the current choices and that this browser has not voted on it before.
  async voteHardWord(socketId, wordText, voterId) {
    if (this.state !== ROOM_STATES.SELECTING_WORD || socketId !== this.currentDrawerId) {
      return { success: false, error: this.t('voteInvalid') };
    }
    const choice = this.wordChoices.find(w => w.word === wordText);
    if (!choice || typeof choice.id !== 'number') return { success: false, error: this.t('voteInvalid') };
    const r = await wordStore.vote(choice.id, voterId);
    if (!r.ok) {
      const key = r.error === 'rate' ? 'voteRate' : (r.error === 'unavailable' ? 'voteUnavailable' : 'voteInvalid');
      return { success: false, error: this.t(key) };
    }
    if (!r.counted) return { success: false, already: true, error: this.t('voteAlready') };
    return { success: true, message: this.t('voteThanks') };
  }

  pickThreeWords(avoid = new Set()) {
    const custom = this.settings.customWords || [];
    const customCat = this.t('customWord');
    const wordDeck = getDeck(this.language);

    // Private room using only the host's own words
    if (this.settings.customWordsOnly && custom.length >= 3) {
      let source = custom.filter(w => !avoid.has(w));
      if (source.length < 3) source = custom;
      const pool = this.shuffleCopy(source);
      return pool.slice(0, 3).map(w => ({ id: null, word: w, category: customCat }));
    }

    // No words at all for this language (should not happen): use the other language's deck rather than crash
    if (wordDeck.size() === 0) {
      const other = getDeck(this.language === 'en' ? 'bn' : 'en');
      const out = []; const u = new Set();
      while (out.length < 3 && other.size() > 0) { const w = other.draw(u); u.add(w.word); out.push(w); }
      return out;
    }

    // Normal play: words come from the shared deck, so a word that was shown
    // does not come back (in any room) until the whole word list has been used.
    const selected = [];
    const used = new Set(avoid);
    const customChance = custom.length > 0 ? custom.length / (custom.length + wordDeck.size()) : 0;

    while (selected.length < 3) {
      if (customChance > 0 && Math.random() < customChance) {
        const candidates = custom.filter(w => !used.has(w));
        if (candidates.length > 0) {
          const w = candidates[Math.floor(Math.random() * candidates.length)];
          used.add(w);
          selected.push({ id: null, word: w, category: customCat });
          continue;
        }
      }
      const w = wordDeck.draw(used);
      used.add(w.word);
      selected.push(w);
    }
    return selected;
  }

  shuffleCopy(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  startDrawingTurn(word, category, wordId = null) {
    this.state = ROOM_STATES.DRAWING;
    this.currentWord = word;
    this.currentWordId = wordId;
    if (wordId !== null) wordStore.recordSelected(wordId);
    this.currentCategory = category;
    this.timeLeft = this.settings.drawTime;
    this.turnStartTime = Date.now();
    this.revealedIndices.clear();

    const drawer = this.players.get(this.currentDrawerId);
    const wordStructure = this.U.getWordStructure(word);

    // Tell drawer their word
    this.emitTo(this.currentDrawerId, 'start_drawing', {
      word: word,
      category: category,
      timeLimit: this.settings.drawTime,
      isDrawer: true
    });

    // Tell other players turn started with masked hint
    const initialMask = this.U.createHintMask(word, []);
    this.players.forEach((p, id) => {
      if (id !== this.currentDrawerId) {
        this.emitTo(id, 'start_guessing', {
          category: category,
          hintMask: initialMask,
          letterCount: wordStructure.hintDisplay,
          timeLimit: this.settings.drawTime,
          drawerName: drawer?.nickname || this.t('drawerFallback')
        });
      }
    });

    // Setup hint reveals
    this.scheduleHints();

    // Turn timer countdown
    this.turnTimer = setInterval(() => {
      this.timeLeft--;
      this.broadcast('timer_tick', { timeLeft: this.timeLeft, state: this.state });

      if (this.timeLeft <= 0) {
        this.clearAllTimers();
        this.endTurn(false);
      }
    }, 1000);
  }

  scheduleHints() {
    const graphemes = this.U.getGraphemes(this.currentWord);
    // Find valid indices (not spaces)
    const validIndices = [];
    graphemes.forEach((g, idx) => {
      if (g.trim() && g !== '-' && g !== '/') {
        validIndices.push(idx);
      }
    });

    // Reveal 1st hint at ~60% time left
    const firstHintTime = Math.floor(this.settings.drawTime * 0.4); // after 40% elapsed
    // Reveal 2nd hint at ~30% time left (if word length > 3)
    const secondHintTime = Math.floor(this.settings.drawTime * 0.7); // after 70% elapsed

    const t1 = setTimeout(() => {
      if (this.state === ROOM_STATES.DRAWING && validIndices.length > 2) {
        const randIdx = validIndices[Math.floor(Math.random() * validIndices.length)];
        this.revealedIndices.add(randIdx);
        this.broadcastHintUpdate();
      }
    }, firstHintTime * 1000);

    const t2 = setTimeout(() => {
      if (this.state === ROOM_STATES.DRAWING && validIndices.length > 4) {
        const remaining = validIndices.filter(i => !this.revealedIndices.has(i));
        if (remaining.length > 0) {
          const randIdx = remaining[Math.floor(Math.random() * remaining.length)];
          this.revealedIndices.add(randIdx);
          this.broadcastHintUpdate();
        }
      }
    }, secondHintTime * 1000);

    this.hintTimers.push(t1, t2);
  }

  broadcastHintUpdate() {
    const mask = this.U.createHintMask(this.currentWord, Array.from(this.revealedIndices));
    this.players.forEach((p, id) => {
      if (id !== this.currentDrawerId) {
        this.emitTo(id, 'hint_update', { hintMask: mask });
      }
    });
  }

  getWordHintForPlayer(socketId) {
    if (socketId === this.currentDrawerId) {
      return this.currentWord;
    }
    return this.U.createHintMask(this.currentWord, Array.from(this.revealedIndices));
  }

  // --- Guessing & Chat ---

  handleChatMessage(socketId, messageText) {
    const player = this.players.get(socketId);
    if (!player || !messageText) return;

    const trimmed = messageText.trim();
    if (!trimmed) return;

    // If player is drawer, they cannot guess or reveal the word in chat
    if (socketId === this.currentDrawerId) {
      // Check if message contains secret word
      if (this.currentWord && this.U.isMatch(trimmed, this.currentWord)) {
        this.emitTo(socketId, 'system_message', {
          type: 'warning',
          text: this.t('drawerCantReveal')
        });
        return;
      }
      this.broadcast('chat_message', {
        senderId: socketId,
        sender: player.nickname,
        text: trimmed,
        isDrawer: true
      });
      return;
    }

    // Someone who already guessed right must not be able to type the answer again:
    // it would show the word to everybody who is still guessing.
    if (this.state === ROOM_STATES.DRAWING && player.hasGuessed &&
        this.U.isMatch(trimmed, this.currentWord)) {
      this.emitTo(socketId, 'system_message', {
        type: 'warning',
        text: this.t('alreadyGuessed')
      });
      return;
    }

    // If in drawing state and player hasn't guessed yet
    if (this.state === ROOM_STATES.DRAWING && !player.hasGuessed) {
      // Check correct guess
      if (this.U.isMatch(trimmed, this.currentWord)) {
        this.handleCorrectGuess(player);
        return;
      }

      // Check close guess
      if (this.U.isCloseGuess(trimmed, this.currentWord)) {
        this.emitTo(socketId, 'system_message', {
          type: 'close_guess',
          text: this.t('closeGuess', { text: trimmed })
        });
      }
    }

    // Normal chat message
    // If player already guessed, their messages only show to other guessed players or marked as green
    this.broadcast('chat_message', {
      senderId: socketId,
      sender: player.nickname,
      text: trimmed,
      hasGuessed: player.hasGuessed
    });
  }

  handleCorrectGuess(player) {
    player.hasGuessed = true;
    player.guessTime = Date.now();
    this.correctGuesserCount++;

    // Calculate guesser points based on time left
    // Max 500, min 100
    const ratio = Math.max(0.1, this.timeLeft / this.settings.drawTime);
    const pointsGained = Math.round(100 + ratio * 400);
    player.turnScore = pointsGained;
    player.score += pointsGained;

    // Calculate drawer bonus points: drawer gets points for each player who guesses correctly
    const drawer = this.players.get(this.currentDrawerId);
    const eligibleGuessers = Math.max(1, this.players.size - 1);
    if (drawer) {
      const drawerGain = Math.round(250 / eligibleGuessers);
      drawer.turnScore += drawerGain;
      drawer.score += drawerGain;
    }

    // Notify player who guessed
    this.emitTo(player.id, 'guess_success', {
      points: pointsGained,
      word: this.currentWord
    });

    // Notify room without revealing word
    this.broadcast('system_message', {
      type: 'correct_guess',
      text: this.t('correctGuess', { name: player.nickname, points: pointsGained })
    });

    this.broadcastPlayerList();

    // Check if all non-drawer players guessed
    this.checkAllGuessed();
  }

  checkAllGuessed() {
    let allGuessed = true;
    for (const [id, p] of this.players) {
      if (id !== this.currentDrawerId && !p.hasGuessed) {
        allGuessed = false;
        break;
      }
    }

    if (allGuessed && this.players.size > 1) {
      // Fast forward timer to 2 seconds for a smooth finish
      if (this.timeLeft > 2) {
        this.timeLeft = 2;
        this.broadcast('timer_tick', { timeLeft: this.timeLeft, state: this.state });
      }
    }
  }

  endTurn(wasAborted = false) {
    this.clearAllTimers();
    this.state = ROOM_STATES.TURN_END;
    if (this.currentWordId !== null && this.correctGuesserCount > 0) wordStore.recordGuessed(this.currentWordId);

    const roundScores = Array.from(this.players.values()).map(p => ({
      id: p.id,
      nickname: p.nickname,
      turnScore: p.turnScore,
      totalScore: p.score,
      hasGuessed: p.hasGuessed,
      isDrawer: p.id === this.currentDrawerId
    }));

    this.broadcast('turn_ended', {
      word: this.currentWord,
      category: this.currentCategory,
      wasAborted: wasAborted,
      likes: Array.from(this.reactions.values()).filter(r => r === 'like').length,
      dislikes: Array.from(this.reactions.values()).filter(r => r === 'dislike').length,
      scores: roundScores
    });

    // 5-second intermission before next turn
    this.turnTimer = setTimeout(() => {
      this.nextTurn();
    }, 5000);
  }

  endGame() {
    this.clearAllTimers();
    this.clearGrace();
    this.savedScores.clear();
    this.state = ROOM_STATES.GAME_OVER;
    stats.gameCompleted(this.gameRecordId);
    this.gameRecordId = null;

    // Calculate podium
    const rankedPlayers = Array.from(this.players.values())
      .sort((a, b) => b.score - a.score)
      .map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        nickname: p.nickname,
        avatar: p.avatar,
        score: p.score
      }));

    this.broadcast('game_over', {
      leaderboard: rankedPlayers
    });

    // After 12 seconds, return room to LOBBY
    this.turnTimer = setTimeout(() => {
      this.state = ROOM_STATES.LOBBY;
      for (const p of this.players.values()) {
        p.resetForGame();
      }
      this.broadcastPlayerList();
      this.broadcast('return_to_lobby', {});
      // Start a fresh game automatically if players are still in the room
      this.scheduleAutoRestart();
    }, 12000);
  }

  endGamePrematurely(reason) {
    this.clearAllTimers();
    this.clearGrace();
    this.savedScores.clear();
    this.state = ROOM_STATES.LOBBY;
    for (const p of this.players.values()) {
      p.resetForGame();
    }
    this.broadcastPlayerList();
    this.broadcast('game_reset', { reason });
  }

  // --- Drawing Actions Sync ---

  handleDrawStroke(socketId, strokeData) {
    if (this.state !== ROOM_STATES.DRAWING || socketId !== this.currentDrawerId) {
      return;
    }
    if (this.redoStack.length) this.redoStack = [];
    this.drawHistory.push(strokeData);
    // Broadcast stroke to everyone else
    this.players.forEach((p, id) => {
      if (id !== socketId) {
        this.emitTo(id, 'draw_stroke', strokeData);
      }
    });
  }

  handleCanvasClear(socketId) {
    if (this.state !== ROOM_STATES.DRAWING || socketId !== this.currentDrawerId) {
      return;
    }
    if (this.redoStack.length) this.redoStack = [];
    this.drawHistory.push({ type: 'clear' });
    this.players.forEach((p, id) => {
      if (id !== socketId) {
        this.emitTo(id, 'canvas_clear', {});
      }
    });
  }

  handleCanvasFill(socketId, fillData) {
    if (this.state !== ROOM_STATES.DRAWING || socketId !== this.currentDrawerId) {
      return;
    }
    if (this.redoStack.length) this.redoStack = [];
    this.drawHistory.push({ type: 'fill', ...fillData });
    this.players.forEach((p, id) => {
      if (id !== socketId) {
        this.emitTo(id, 'canvas_fill', fillData);
      }
    });
  }

  handleCanvasUndo(socketId) {
    if (this.state !== ROOM_STATES.DRAWING || socketId !== this.currentDrawerId) {
      return;
    }
    if (this.drawHistory.length === 0) return;

    // One finger/mouse drag is saved as many small pieces that share a strokeId.
    // Undo must remove the whole drag, not just the last tiny piece.
    const last = this.drawHistory.pop();
    const group = [last];
    if (last && last.strokeId) {
      while (
        this.drawHistory.length > 0 &&
        this.drawHistory[this.drawHistory.length - 1].strokeId === last.strokeId
      ) {
        group.unshift(this.drawHistory.pop());
      }
    }
    // Keep what was removed so Redo can bring it back
    this.redoStack.push(group);
    if (this.redoStack.length > 30) this.redoStack.shift();

    this.broadcast('canvas_sync', { drawHistory: this.drawHistory });
  }

  handleCanvasRedo(socketId) {
    if (this.state !== ROOM_STATES.DRAWING || socketId !== this.currentDrawerId) {
      return;
    }
    const group = this.redoStack.pop();
    if (!group) return;
    this.drawHistory.push(...group);
    this.broadcast('canvas_sync', { drawHistory: this.drawHistory });
  }

  // Like / dislike for the current drawing: one vote per player per drawing
  handleReaction(socketId, type) {
    if (this.state !== ROOM_STATES.DRAWING || socketId === this.currentDrawerId) return;
    if (type !== 'like' && type !== 'dislike') return;
    const player = this.players.get(socketId);
    if (!player || this.reactions.has(socketId)) return;

    this.reactions.set(socketId, type);
    this.broadcast('system_message', {
      type: type === 'like' ? 'reaction_like' : 'reaction_dislike',
      text: type === 'like'
        ? this.t('reactionLike', { name: player.nickname })
        : this.t('reactionDislike', { name: player.nickname })
    });
  }

  updateSettings(socketId, newSettings) {
    const player = this.players.get(socketId);
    if (!player || !player.isHost) {
      return { success: false, error: this.t('onlyHostSettings') };
    }
    if (this.state !== ROOM_STATES.LOBBY) {
      return { success: false, error: this.t('noSettingsDuringGame') };
    }

    if (newSettings.rounds) {
      this.settings.rounds = Math.max(2, Math.min(10, parseInt(newSettings.rounds, 10) || 3));
    }
    if (newSettings.drawTime) {
      this.settings.drawTime = Math.max(40, Math.min(140, parseInt(newSettings.drawTime, 10) || 80));
    }
    if (typeof newSettings.customWordsOnly === 'boolean') {
      this.settings.customWordsOnly = newSettings.customWordsOnly;
    }
    if (Array.isArray(newSettings.customWords)) {
      this.settings.customWords = newSettings.customWords
        .map(w => String(w).trim())
        .filter(w => w.length > 0)
        .slice(0, 100);
    }

    this.broadcast('settings_updated', this.settings);
    return { success: true, settings: this.settings };
  }

  // Public rooms only: automatically start a new game 5 seconds after the podium,
  // if 2+ players remain. Private rooms are restarted manually by the host.
  scheduleAutoRestart() {
    if (this.isPrivate) return;
    if (this.autoRestartTimer || this.players.size < 2) return;

    this.broadcast('system_message', {
      type: 'info',
      text: this.t('autoRestart')
    });

    this.autoRestartTimer = setTimeout(() => {
      this.autoRestartTimer = null;
      if (this.state === ROOM_STATES.LOBBY && this.players.size >= 2) {
        const host = Array.from(this.players.values()).find(p => p.isHost)
          || this.players.values().next().value;
        if (host) this.startGame(host.id);
      }
    }, 5000);
  }

  clearAllTimers() {
    if (this.autoRestartTimer) {
      clearTimeout(this.autoRestartTimer);
      this.autoRestartTimer = null;
    }
    if (this.turnTimer) {
      clearInterval(this.turnTimer);
      clearTimeout(this.turnTimer);
      this.turnTimer = null;
    }
    this.hintTimers.forEach(t => clearTimeout(t));
    this.hintTimers = [];
  }
}

module.exports = { Room, ROOM_STATES };
