// public/js/main.js
// Main Application Controller for BanglaScribble

document.addEventListener('DOMContentLoaded', () => {
  // --- Audio, Canvas, Chat instances ---
  const sound = window.soundEffects;
  let socket = null;
  let drawingCanvas = null;
  let chatManager = null;

  // --- Local State ---
  let myPlayerId = null;
  let myPlayerInfo = {
    nickname: localStorage.getItem('banglascribble_nick') || getRandomBengaliName(),
    avatar: AvatarHelper.getRandomAvatar()
  };
  // Anonymous id for this browser (lets the server stop a kicked player from instantly rejoining)
  try {
    let cid = localStorage.getItem('banglascribble_cid');
    if (!cid) {
      cid = Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem('banglascribble_cid', cid);
    }
    myPlayerInfo.clientId = cid;
  } catch (e) { /* storage blocked: kick still works, only the rejoin block is skipped */ }
  let currentRoom = null;
  let isMyDrawingTurn = false;

  // --- DOM Elements ---
  const lobbyView = document.getElementById('lobby-view');
  const gameView = document.getElementById('game-view');

  // Lobby Inputs
  const nickInput = document.getElementById('nickname-input');
  const avatarPreview = document.getElementById('avatar-preview');
  const btnRandomAvatar = document.getElementById('btn-random-avatar');
  const btnPlayPublic = document.getElementById('btn-play-public');
  const btnCreatePrivate = document.getElementById('btn-create-private');
  const btnJoinCode = document.getElementById('btn-join-code');
  const joinCodeInput = document.getElementById('join-code-input');

  // Game UI
  const headerRoomCode = document.getElementById('header-room-code');
  const headerRound = document.getElementById('header-round');
  const headerTimer = document.getElementById('header-timer');
  const headerWordHint = document.getElementById('header-word-hint');
  const headerWordCategory = document.getElementById('header-word-category');
  const btnCopyLink = document.getElementById('btn-copy-link');
  const btnMute = document.getElementById('btn-mute');
  const btnLeave = document.getElementById('btn-leave');

  const playerListContainer = document.getElementById('player-list');
  const hostControlBar = document.getElementById('host-control-bar');
  const btnStartGame = document.getElementById('btn-start-game');

  // Canvas and Tools
  const canvasElement = document.getElementById('drawing-canvas');
  const drawerToolbar = document.getElementById('drawer-toolbar');
  const colorPalette = document.getElementById('color-palette');
  const brushSizes = document.querySelectorAll('.brush-size-btn');
  // Only the real tools (brush, eraser, fill). Undo and Clear are actions, not tools.
  const toolBtns = document.querySelectorAll('.tool-btn[data-tool]');
  const btnUndo = document.getElementById('btn-undo');
  const btnClear = document.getElementById('btn-clear');

  // Chat
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const btnSendChat = document.getElementById('btn-send-chat');
  const btnToggleBanglaHelper = document.getElementById('btn-toggle-bangla-helper');
  const banglaHelperTray = document.getElementById('bangla-helper-tray');

  // Modals / Overlays
  const overlayWordChoice = document.getElementById('overlay-word-choice');
  const wordChoicesList = document.getElementById('word-choices-list');
  const wordChoiceTimer = document.getElementById('word-choice-timer');

  const overlayTurnResult = document.getElementById('overlay-turn-result');
  const turnResultWord = document.getElementById('turn-result-word');
  const turnResultCategory = document.getElementById('turn-result-category');
  const turnResultScores = document.getElementById('turn-result-scores');

  const overlayGameOver = document.getElementById('overlay-game-over');
  const podiumContainer = document.getElementById('podium-container');

  const toastNotification = document.getElementById('toast-notification');

  // Settings Modal
  const settingsModal = document.getElementById('settings-modal');
  const btnOpenSettings = document.getElementById('btn-open-settings');
  const btnCloseSettings = document.getElementById('btn-close-settings');
  const btnSaveSettings = document.getElementById('btn-save-settings');
  const settingRounds = document.getElementById('setting-rounds');
  const settingDrawTime = document.getElementById('setting-draw-time');
  const settingCustomWords = document.getElementById('setting-custom-words');

  // --- Initialize Subsystems ---
  drawingCanvas = new DrawingCanvas(canvasElement);
  chatManager = new ChatManager(chatMessages, chatInput, btnSendChat);

  // Initialize Socket.io
  socket = io();

  // Check URL query parameters for invite link: ?room=XYZ
  const urlParams = new URLSearchParams(window.location.search);
  const inviteRoom = urlParams.get('room');
  if (inviteRoom) {
    joinCodeInput.value = inviteRoom.toUpperCase();
  }

  // --- Helpers ---
  function getRandomBengaliName() {
    const names = [
      'মেঘদূত', 'রংধনু', 'ঝড়োহাওয়া', 'দোয়েল', 'শালিক', 'জোনাকি', 'নীলকণ্ঠ',
      'একতারা', 'ঘুড়ি', 'পালতোলা', 'নবান্ন', 'শিমুল', 'পলাশ', 'বকুল', 'কাজলা'
    ];
    return names[Math.floor(Math.random() * names.length)];
  }

  function updateAvatarPreview() {
    avatarPreview.innerHTML = AvatarHelper.renderSVG(myPlayerInfo.avatar, 84);
  }

  function showToast(msg, duration = 3000) {
    toastNotification.textContent = msg;
    toastNotification.classList.remove('hidden');
    toastNotification.classList.add('visible');
    setTimeout(() => {
      toastNotification.classList.remove('visible');
      setTimeout(() => toastNotification.classList.add('hidden'), 300);
    }, duration);
  }

  function showView(viewName) {
    if (viewName === 'game') {
      lobbyView.classList.add('hidden');
      gameView.classList.remove('hidden');
    } else {
      gameView.classList.add('hidden');
      lobbyView.classList.remove('hidden');
      overlayWordChoice.classList.add('hidden');
      overlayTurnResult.classList.add('hidden');
      overlayGameOver.classList.add('hidden');
      // Remove query param
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }

  // --- Bind Lobby Events ---
  nickInput.value = myPlayerInfo.nickname;
  nickInput.addEventListener('input', (e) => {
    myPlayerInfo.nickname = e.target.value.trim() || 'খেলোয়াড়';
    localStorage.setItem('banglascribble_nick', myPlayerInfo.nickname);
  });

  updateAvatarPreview();

  btnRandomAvatar.addEventListener('click', () => {
    myPlayerInfo.avatar = AvatarHelper.getRandomAvatar();
    updateAvatarPreview();
  });

  btnPlayPublic.addEventListener('click', () => {
    if (!myPlayerInfo.nickname) {
      alert('অনুগ্রহ করে একটি নাম লিখুন!');
      return;
    }
    btnPlayPublic.disabled = true;
    socket.emit('join_public', myPlayerInfo, (res) => {
      btnPlayPublic.disabled = false;
      if (res && res.success) {
        setupRoom(res);
      } else {
        alert(res?.error || 'রুমে প্রবেশ করা যায়নি।');
      }
    });
  });

  btnCreatePrivate.addEventListener('click', () => {
    if (!myPlayerInfo.nickname) {
      alert('অনুগ্রহ করে একটি নাম লিখুন!');
      return;
    }
    btnCreatePrivate.disabled = true;
    socket.emit('create_private', myPlayerInfo, (res) => {
      btnCreatePrivate.disabled = false;
      if (res && res.success) {
        setupRoom(res);
      } else {
        alert(res?.error || 'রুম তৈরি করা যায়নি।');
      }
    });
  });

  btnJoinCode.addEventListener('click', () => {
    const code = joinCodeInput.value.trim().toUpperCase();
    if (!code) {
      alert('অনুগ্রহ করে রুম কোডটি লিখুন!');
      return;
    }
    if (!myPlayerInfo.nickname) {
      alert('অনুগ্রহ করে একটি নাম লিখুন!');
      return;
    }
    btnJoinCode.disabled = true;
    socket.emit('join_room', { roomId: code, ...myPlayerInfo }, (res) => {
      btnJoinCode.disabled = false;
      if (res && res.success) {
        setupRoom(res);
      } else {
        alert(res?.error || 'রুমে প্রবেশ করা যায়নি।');
      }
    });
  });

  function setupRoom(roomData) {
    currentRoom = roomData;
    showView('game');

    headerRoomCode.textContent = roomData.roomId;
    updatePlayerList(roomData.players);

    // Host controls
    if (roomData.isHost) {
      hostControlBar.classList.remove('hidden');
      if (roomData.isPrivate) {
        btnOpenSettings.classList.remove('hidden');
      } else {
        btnOpenSettings.classList.add('hidden');
      }
    } else {
      hostControlBar.classList.add('hidden');
    }

    // Set URL parameter for easy sharing
    const newUrl = `${window.location.origin}${window.location.pathname}?room=${roomData.roomId}`;
    window.history.replaceState({}, document.title, newUrl);
  }

  // --- Copy Room Link ---
  btnCopyLink.addEventListener('click', () => {
    if (!currentRoom) return;
    const shareUrl = `${window.location.origin}${window.location.pathname}?room=${currentRoom.roomId}`;
    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast('📋 রুমের ইনভাইট লিংক কপি করা হয়েছে!');
    }).catch(() => {
      prompt('লিংকটি কপি করে বন্ধুদের পাঠান:', shareUrl);
    });
  });

  // --- Audio Mute Button ---
  btnMute.addEventListener('click', () => {
    const isMuted = sound.toggleMute();
    btnMute.textContent = isMuted ? '🔇' : '🔊';
    showToast(isMuted ? 'শব্দ বন্ধ করা হয়েছে' : 'শব্দ চালু করা হয়েছে');
  });
  if (sound.isMuted) btnMute.textContent = '🔇';

  // --- Leave Room ---
  btnLeave.addEventListener('click', () => {
    if (confirm('আপনি কি রুম থেকে বের হয়ে যেতে চান?')) {
      window.location.reload();
    }
  });

  // --- Host Game Start ---
  btnStartGame.addEventListener('click', () => {
    btnStartGame.disabled = true;
    socket.emit('start_game', (res) => {
      btnStartGame.disabled = false;
      if (!res.success) {
        alert(res.error || 'খেলা শুরু করা সম্ভব হয়নি।');
      }
    });
  });

  // --- Settings Modal Events ---
  btnOpenSettings.addEventListener('click', () => {
    if (currentRoom && currentRoom.settings) {
      settingRounds.value = currentRoom.settings.rounds || 3;
      settingDrawTime.value = currentRoom.settings.drawTime || 80;
      settingCustomWords.value = (currentRoom.settings.customWords || []).join(', ');
    }
    settingsModal.classList.remove('hidden');
  });

  btnCloseSettings.addEventListener('click', () => {
    settingsModal.classList.add('hidden');
  });

  btnSaveSettings.addEventListener('click', () => {
    const rounds = parseInt(settingRounds.value, 10);
    const drawTime = parseInt(settingDrawTime.value, 10);
    const customWords = settingCustomWords.value
      .split(',')
      .map(w => w.trim())
      .filter(w => w.length > 0);

    socket.emit('update_settings', { rounds, drawTime, customWords }, (res) => {
      if (res && res.success) {
        currentRoom.settings = res.settings;
        showToast('সেটিংস সফলভাবে আপডেট হয়েছে!');
        settingsModal.classList.add('hidden');
      } else {
        alert(res?.error || 'সেটিংস আপডেট করা যায়নি।');
      }
    });
  });

  // --- Color Palette Setup ---
  const colors = [
    '#000000', '#ffffff', '#7f8c8d', '#d63031', '#e17055',
    '#f1c40f', '#00b894', '#0984e3', '#6c5ce7', '#fd79a8',
    '#6ab04c', '#e67e22', '#8e44ad', '#2c3e50', '#a29bfe', '#fab1a0'
  ];

  colors.forEach((color, idx) => {
    const swatch = document.createElement('div');
    swatch.className = `color-swatch ${idx === 0 ? 'active' : ''}`;
    swatch.style.backgroundColor = color;
    if (color === '#ffffff') swatch.style.border = '1px solid #cbd5e1';
    swatch.addEventListener('click', () => {
      document.querySelectorAll('.color-swatch').forEach(s => s.classList.remove('active'));
      swatch.classList.add('active');
      drawingCanvas.currentColor = color;
      if (drawingCanvas.currentTool === 'eraser') {
        setTool('brush');
      }
    });
    colorPalette.appendChild(swatch);
  });

  // --- Tools & Brush Sizes ---
  function setTool(toolName) {
    drawingCanvas.currentTool = toolName;
    toolBtns.forEach(b => {
      b.classList.toggle('active', b.dataset.tool === toolName);
    });
  }

  toolBtns.forEach(btn => {
    btn.addEventListener('click', () => setTool(btn.dataset.tool));
  });

  brushSizes.forEach(btn => {
    btn.addEventListener('click', () => {
      brushSizes.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      drawingCanvas.brushSize = parseInt(btn.dataset.size, 10);
    });
  });

  btnUndo.addEventListener('click', () => {
    if (isMyDrawingTurn) {
      socket.emit('canvas_undo');
    }
  });

  btnClear.addEventListener('click', () => {
    if (isMyDrawingTurn) {
      drawingCanvas.clear();
      sound.playClear();
      socket.emit('canvas_clear');
    }
  });

  // Wire Canvas outgoing callbacks to Socket
  drawingCanvas.onStroke = (strokeData) => {
    if (isMyDrawingTurn) {
      socket.emit('draw_stroke', strokeData);
    }
  };

  drawingCanvas.onFill = (fillData) => {
    if (isMyDrawingTurn) {
      socket.emit('canvas_fill', fillData);
    }
  };

  // --- Chat & Bengali Helper ---
  chatManager.onSendMessage = (text) => {
    socket.emit('chat_message', text);
  };

  // Bengali Quick Characters Tray
  const banglaChars = [
    'া', 'ি', 'ী', 'ু', 'ূ', 'ৃ', 'ে', 'ৈ', 'ো', 'ৌ',
    '্', 'ৎ', 'ং', 'ঃ', 'ঁ', 'ড়', 'ঢ়', 'য়', 'ক্ষ', 'জ্ঞ'
  ];

  banglaChars.forEach(char => {
    const btn = document.createElement('button');
    btn.className = 'bangla-char-btn';
    btn.textContent = char;
    btn.addEventListener('click', () => {
      chatManager.insertChar(char);
    });
    banglaHelperTray.appendChild(btn);
  });

  btnToggleBanglaHelper.addEventListener('click', () => {
    banglaHelperTray.classList.toggle('hidden');
  });

  // --- Player List UI Update ---
  function updatePlayerList(players) {
    playerListContainer.innerHTML = '';
    const sorted = [...players].sort((a, b) => b.score - a.score);
    const meInList = players.find(pl => pl.id === socket.id);

    sorted.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'player-card';
      if (p.id === socket.id) card.classList.add('is-me');
      if (p.isDrawing) card.classList.add('is-drawing');
      if (p.hasGuessed) card.classList.add('has-guessed');

      const avatarBox = document.createElement('div');
      avatarBox.className = 'player-avatar-box';
      avatarBox.innerHTML = AvatarHelper.renderSVG(p.avatar, 38);

      const infoBox = document.createElement('div');
      infoBox.className = 'player-info-box';

      const nameRow = document.createElement('div');
      nameRow.className = 'player-name-row';
      nameRow.textContent = `#${idx + 1} ${p.nickname}`;

      if (p.isHost) {
        const hostBadge = document.createElement('span');
        hostBadge.className = 'badge-host';
        hostBadge.textContent = ' 👑';
        nameRow.appendChild(hostBadge);
      }
      if (p.isDrawing) {
        const drawBadge = document.createElement('span');
        drawBadge.className = 'badge-drawer';
        drawBadge.textContent = ' ✏️';
        nameRow.appendChild(drawBadge);
      }
      if (p.hasGuessed) {
        const guessBadge = document.createElement('span');
        guessBadge.className = 'badge-guessed';
        guessBadge.textContent = ' ✅';
        nameRow.appendChild(guessBadge);
      }

      const scoreRow = document.createElement('div');
      scoreRow.className = 'player-score-row';
      scoreRow.textContent = `${p.score} পয়েন্ট`;

      infoBox.appendChild(nameRow);
      infoBox.appendChild(scoreRow);

      card.appendChild(avatarBox);
      card.appendChild(infoBox);

      // Tap a player to kick: public rooms = vote kick, private rooms = host only
      const canAct = currentRoom && p.id !== socket.id &&
        (currentRoom.isPrivate ? !!(meInList && meInList.isHost) : true);
      if (canAct) {
        card.classList.add('is-clickable');
        card.addEventListener('click', () => openPlayerSheet(p));
      }

      playerListContainer.appendChild(card);
    });
  }

  // --- Player action sheet (vote kick / host kick) ---
  const playerSheet = document.getElementById('player-sheet');
  const playerSheetName = document.getElementById('player-sheet-name');
  const playerSheetHint = document.getElementById('player-sheet-hint');
  const playerSheetAction = document.getElementById('player-sheet-action');
  const playerSheetCancel = document.getElementById('player-sheet-cancel');
  let sheetTarget = null;

  function openPlayerSheet(p) {
    sheetTarget = p;
    const isPrivate = currentRoom && currentRoom.isPrivate;
    playerSheetName.textContent = p.nickname;
    playerSheetAction.textContent = isPrivate ? '❌ রুম থেকে কিক করুন' : '🗳️ ভোট কিক করুন';
    playerSheetHint.textContent = isPrivate
      ? 'হোস্ট হিসেবে আপনি সরাসরি এই খেলোয়াড়কে বের করে দিতে পারেন।'
      : 'বেশিরভাগ খেলোয়াড় ভোট দিলে এই খেলোয়াড়কে রুম থেকে বের করে দেওয়া হবে।';
    playerSheet.classList.remove('hidden');
  }

  function closePlayerSheet() {
    playerSheet.classList.add('hidden');
    sheetTarget = null;
  }

  playerSheetCancel.addEventListener('click', closePlayerSheet);
  playerSheet.addEventListener('click', (e) => {
    if (e.target === playerSheet) closePlayerSheet();
  });
  playerSheetAction.addEventListener('click', () => {
    if (!sheetTarget || !currentRoom) return;
    const eventName = currentRoom.isPrivate ? 'kick_player' : 'vote_kick';
    const targetId = sheetTarget.id;
    playerSheetAction.disabled = true;
    socket.emit(eventName, targetId, (res) => {
      playerSheetAction.disabled = false;
      closePlayerSheet();
      if (res && !res.success) {
        alert(res.error || 'কিক করা সম্ভব হয়নি।');
      }
    });
  });

  // You were kicked out of the room
  socket.on('kicked', (data) => {
    alert((data && data.text) || 'আপনাকে এই রুম থেকে বের করে দেওয়া হয়েছে।');
    window.location.href = window.location.pathname;
  });

  // --- Socket.IO Event Handlers ---

  socket.on('connect', () => {
    myPlayerId = socket.id;
  });

  // Live number of players currently playing (shown on the home page)
  socket.on('online_count', (count) => {
    const el = document.getElementById('online-count');
    if (el) el.textContent = Number(count).toLocaleString('bn-BD');
  });

  socket.on('room_players', (players) => {
    updatePlayerList(players);
    // Update host control visibility if host changed
    const me = players.find(p => p.id === socket.id);
    if (me && me.isHost) {
      hostControlBar.classList.remove('hidden');
    }
  });

  socket.on('system_message', (msg) => {
    chatManager.appendSystemMessage(msg);
    if (msg.type === 'correct_guess') {
      sound.playCorrectGuess();
    }
  });

  socket.on('chat_message', (msg) => {
    chatManager.appendMessage({
      sender: msg.sender,
      text: msg.text,
      isDrawer: msg.isDrawer,
      hasGuessed: msg.hasGuessed,
      isSelf: msg.senderId === socket.id
    });
  });

  socket.on('guess_success', (data) => {
    sound.playCorrectGuess();
    showToast(`🎉 সঠিক উত্তর দিয়েছেন! +${data.points} পয়েন্ট!`, 4000);
  });

  // Game Start & Rounds
  socket.on('game_started', (data) => {
    hostControlBar.classList.add('hidden');
    showToast('🚀 খেলা শুরু হয়েছে! শুভকামনা!', 3000);
  });

  socket.on('round_starting', (data) => {
    headerRound.textContent = `রাউন্ড ${data.round} / ${data.totalRounds}`;
    headerWordCategory.textContent = '';
    headerWordHint.textContent = `${data.drawerName} শব্দ নির্বাচন করছেন...`;

    overlayTurnResult.classList.add('hidden');
    overlayGameOver.classList.add('hidden');
  });

  // Drawer word selection overlay
  socket.on('choose_word', (data) => {
    isMyDrawingTurn = true;
    drawingCanvas.isDrawingEnabled = false;
    overlayWordChoice.classList.remove('hidden');
    wordChoicesList.innerHTML = '';

    let secLeft = data.timeLimit || 15;
    wordChoiceTimer.textContent = `${secLeft} সে.`;

    const choiceInterval = setInterval(() => {
      secLeft--;
      if (secLeft >= 0) wordChoiceTimer.textContent = `${secLeft} সে.`;
      if (secLeft <= 0) clearInterval(choiceInterval);
    }, 1000);

    data.words.forEach(item => {
      const btn = document.createElement('button');
      btn.className = 'word-choice-btn';
      btn.innerHTML = `<span class="wc-word">${item.word}</span><span class="wc-cat">${item.category}</span>`;
      btn.addEventListener('click', () => {
        clearInterval(choiceInterval);
        overlayWordChoice.classList.add('hidden');
        socket.emit('choose_word', item.word);
      });
      wordChoicesList.appendChild(btn);
    });
  });

  // Drawer start drawing
  socket.on('start_drawing', (data) => {
    overlayWordChoice.classList.add('hidden');
    isMyDrawingTurn = true;
    drawingCanvas.isDrawingEnabled = true;
    drawerToolbar.classList.remove('hidden');

    headerWordHint.textContent = data.word;
    headerWordCategory.textContent = `(${data.category})`;
    drawingCanvas.clear();
    sound.playTurnStart();
  });

  // Guessers start guessing
  socket.on('start_guessing', (data) => {
    overlayWordChoice.classList.add('hidden');
    isMyDrawingTurn = false;
    drawingCanvas.isDrawingEnabled = false;
    drawerToolbar.classList.add('hidden');

    headerWordHint.textContent = data.hintMask;
    headerWordCategory.textContent = `[${data.category} - ${data.letterCount}]`;
    drawingCanvas.clear();
    sound.playTurnStart();
  });

  // Hint update
  socket.on('hint_update', (data) => {
    if (!isMyDrawingTurn) {
      headerWordHint.textContent = data.hintMask;
    }
  });

  // Timer tick
  socket.on('timer_tick', (data) => {
    headerTimer.textContent = `${data.timeLeft}s`;
    if (data.timeLeft <= 5 && data.timeLeft > 0) {
      headerTimer.classList.add('timer-urgent');
      sound.playTick();
    } else {
      headerTimer.classList.remove('timer-urgent');
    }
  });

  // Turn ended
  socket.on('turn_ended', (data) => {
    isMyDrawingTurn = false;
    drawingCanvas.isDrawingEnabled = false;
    drawerToolbar.classList.add('hidden');

    overlayTurnResult.classList.remove('hidden');
    turnResultWord.textContent = data.word;
    turnResultCategory.textContent = `ক্যাটাগরি: ${data.category}`;

    turnResultScores.innerHTML = '';
    data.scores.forEach(s => {
      const row = document.createElement('div');
      row.className = 'turn-score-row';
      const name = document.createElement('span');
      name.textContent = s.nickname;
      const gain = document.createElement('span');
      gain.className = s.turnScore > 0 ? 'score-gain-pos' : 'score-gain-zero';
      gain.textContent = s.turnScore > 0 ? `+${s.turnScore}` : '০';
      row.appendChild(name);
      row.appendChild(gain);
      turnResultScores.appendChild(row);
    });
  });

  // Game over
  socket.on('game_over', (data) => {
    overlayTurnResult.classList.add('hidden');
    overlayGameOver.classList.remove('hidden');
    sound.playVictory();

    podiumContainer.innerHTML = '';
    const medals = ['🥇 ১ম স্থান', '🥈 ২য় স্থান', '🥉 ৩য় স্থান'];
    const colors = ['podium-gold', 'podium-silver', 'podium-bronze'];

    data.leaderboard.slice(0, 3).forEach((p, idx) => {
      const step = document.createElement('div');
      step.className = `podium-step ${colors[idx]}`;

      step.innerHTML = `
        <div class="podium-avatar">${AvatarHelper.renderSVG(p.avatar, 54)}</div>
        <div class="podium-medal">${medals[idx]}</div>
        <div class="podium-name">${p.nickname}</div>
        <div class="podium-score">${p.score} পয়েন্ট</div>
      `;
      podiumContainer.appendChild(step);
    });
  });

  socket.on('return_to_lobby', () => {
    overlayGameOver.classList.add('hidden');
    headerWordHint.textContent = 'খেলার জন্য অপেক্ষা করা হচ্ছে...';
    headerWordCategory.textContent = '';
    drawingCanvas.clear();
  });

  socket.on('game_reset', (data) => {
    alert(data.reason || 'খেলা বন্ধ হয়েছে।');
    overlayGameOver.classList.add('hidden');
    overlayTurnResult.classList.add('hidden');
    overlayWordChoice.classList.add('hidden');
  });

  // Canvas drawing sync from server
  socket.on('draw_stroke', (stroke) => {
    drawingCanvas.drawSegment(stroke);
  });

  socket.on('canvas_clear', () => {
    drawingCanvas.clear();
    sound.playClear();
  });

  socket.on('canvas_fill', (fillData) => {
    drawingCanvas.floodFill(fillData.x, fillData.y, fillData.color);
  });

  socket.on('canvas_sync', (data) => {
    drawingCanvas.replayHistory(data.drawHistory);
  });
});
