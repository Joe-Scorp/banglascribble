// public/js/main.js
// Main Application Controller for BanglaScribble

document.addEventListener('DOMContentLoaded', () => {
  // --- Audio, Canvas, Chat instances ---
  const sound = window.soundEffects;
  const t = I18N.t;            // short name for translations
  let socket = null;
  let drawingCanvas = null;
  let chatManager = null;

  // --- Local State ---
  let myPlayerId = null;
  // A nickname the player never typed themselves is "auto": it follows the language they pick.
  let nickIsAuto = !localStorage.getItem('banglascribble_nick');
  let myPlayerInfo = {
    nickname: localStorage.getItem('banglascribble_nick') || getRandomName(),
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
  const gameHeader = document.getElementById('game-header');
  const btnHeaderMenu = document.getElementById('btn-header-menu');
  const headerActions = document.getElementById('header-actions');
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
  const btnRedo = document.getElementById('btn-redo');
  const btnClear = document.getElementById('btn-clear');

  // Chat
  const chatMessages = document.getElementById('chat-messages');
  const chatInput = document.getElementById('chat-input');
  const btnSendChat = document.getElementById('btn-send-chat');
  const btnQuickChat = document.getElementById('btn-quick-chat');
  const quickChatPanel = document.getElementById('quick-chat-panel');

  // Like / dislike and zoom buttons on the drawing sheet
  const reactBar = document.getElementById('react-bar');
  const btnLike = document.getElementById('btn-like');
  const btnDislike = document.getElementById('btn-dislike');
  const btnZoomReset = document.getElementById('btn-zoom-reset');

  // Modals / Overlays
  const overlayWaiting = document.getElementById('overlay-waiting');
  const waitingTitle = document.getElementById('waiting-title');
  const waitingTimer = document.getElementById('waiting-timer');
  const waitingAvatar = document.getElementById('waiting-avatar');
  const overlayWordChoice = document.getElementById('overlay-word-choice');
  const wordChoicesList = document.getElementById('word-choices-list');
  const wordChoiceTimer = document.getElementById('word-choice-timer');

  const overlayTurnResult = document.getElementById('overlay-turn-result');
  const turnResultWord = document.getElementById('turn-result-word');
  const turnResultCategory = document.getElementById('turn-result-category');
  const turnResultScores = document.getElementById('turn-result-scores');
  const turnResultLikes = document.getElementById('turn-result-likes');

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

  // Initialize Socket.io (the language is sent so server messages arrive in the right language)
  socket = io({ auth: { lang: I18N.lang } });

  // Check URL query parameters for invite link: ?room=XYZ (&lang=en)
  const urlParams = new URLSearchParams(window.location.search);
  const inviteRoom = urlParams.get('room');
  if (inviteRoom) {
    joinCodeInput.value = inviteRoom.toUpperCase();
    // Ask the server which language that room uses, and switch the whole site to it before the player joins.
    fetch('/api/room/' + encodeURIComponent(inviteRoom.trim().toUpperCase()))
      .then(r => r.json())
      .then(info => { if (info && info.exists && info.language && info.language !== I18N.lang) I18N.setLang(info.language, false); })
      .catch(() => {});
  }

  // --- Helpers ---
  function getRandomName() {
    const names = I18N.names();
    return names[Math.floor(Math.random() * names.length)];
  }

  // The language of the room we are in (or about to join). Used in share links.
  function currentLangForLinks() { return (currentRoom && currentRoom.language) || I18N.lang; }
  function roomLink(roomId) {
    return `${window.location.origin}${window.location.pathname}?room=${roomId}&lang=${currentLangForLinks()}`;
  }

  // Numbers shown on screen follow the language (১২ in Bengali, 12 in English)
  const fmtSecs = (n) => t('game.secs', { n: I18N.lang === 'bn' ? n : n });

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
      overlayWaiting.classList.add('hidden');
      overlayTurnResult.classList.add('hidden');
      overlayGameOver.classList.add('hidden');
      // Remove the room from the address but keep the language
      window.history.replaceState({}, document.title, window.location.pathname + '?lang=' + I18N.lang);
    }
  }

  // --- Bind Lobby Events ---
  nickInput.value = myPlayerInfo.nickname;
  nickInput.addEventListener('input', (e) => {
    nickIsAuto = false;
    myPlayerInfo.nickname = e.target.value.trim() || t('defaultNick');
    localStorage.setItem('banglascribble_nick', myPlayerInfo.nickname);
  });

  updateAvatarPreview();

  btnRandomAvatar.addEventListener('click', () => {
    myPlayerInfo.avatar = AvatarHelper.getRandomAvatar();
    updateAvatarPreview();
  });

  btnPlayPublic.addEventListener('click', () => {
    if (!myPlayerInfo.nickname) {
      alert(t('dlg.needNick'));
      return;
    }
    btnPlayPublic.disabled = true;
    // Public matchmaking only pairs players who chose the same language
    socket.emit('join_public', { ...myPlayerInfo, lang: I18N.lang }, (res) => {
      btnPlayPublic.disabled = false;
      if (res && res.success) {
        setupRoom(res);
      } else {
        alert(res?.error || t('dlg.joinFail'));
      }
    });
  });

  // Private room: the creator first picks the room language
  const roomLangModal = document.getElementById('room-lang-modal');
  btnCreatePrivate.addEventListener('click', () => {
    if (!myPlayerInfo.nickname) {
      alert(t('dlg.needNick'));
      return;
    }
    roomLangModal.querySelectorAll('.room-lang-btn').forEach(b => b.classList.toggle('btn-primary', b.dataset.roomLang === I18N.lang));
    roomLangModal.classList.remove('hidden');
  });
  document.getElementById('btn-close-room-lang').addEventListener('click', () => roomLangModal.classList.add('hidden'));
  roomLangModal.addEventListener('click', (e) => { if (e.target === roomLangModal) roomLangModal.classList.add('hidden'); });
  roomLangModal.querySelectorAll('.room-lang-btn').forEach(b => {
    b.addEventListener('click', () => {
      const roomLang = b.dataset.roomLang;
      roomLangModal.classList.add('hidden');
      btnCreatePrivate.disabled = true;
      socket.emit('create_private', { ...myPlayerInfo, lang: roomLang, settings: { language: roomLang } }, (res) => {
        btnCreatePrivate.disabled = false;
        if (res && res.success) {
          setupRoom(res);
        } else {
          alert(res?.error || t('dlg.createFail'));
        }
      });
    });
  });

  btnJoinCode.addEventListener('click', () => {
    const code = joinCodeInput.value.trim().toUpperCase();
    if (!code) {
      alert(t('dlg.needCode'));
      return;
    }
    if (!myPlayerInfo.nickname) {
      alert(t('dlg.needNick'));
      return;
    }
    btnJoinCode.disabled = true;
    socket.emit('join_room', { roomId: code, ...myPlayerInfo, lang: I18N.lang }, (res) => {
      btnJoinCode.disabled = false;
      if (res && res.success) {
        setupRoom(res);
      } else {
        alert(res?.error || t('dlg.joinFail'));
      }
    });
  });

  function setupRoom(roomData) {
    currentRoom = roomData;
    // The room decides the language. A player who joined an English room from a Bengali page switches automatically.
    if (roomData.language && roomData.language !== I18N.lang) I18N.setLang(roomData.language, false);
    showView('game');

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
    window.history.replaceState({}, document.title, roomLink(roomData.roomId));
  }

  // --- Copy Room Link ---
  btnCopyLink.addEventListener('click', () => {
    if (!currentRoom) return;
    const shareUrl = roomLink(currentRoom.roomId);
    navigator.clipboard.writeText(shareUrl).then(() => {
      showToast(t('dlg.linkCopied'));
    }).catch(() => {
      prompt(t('dlg.copyPrompt'), shareUrl);
    });
  });

  // --- Top bar menu (phones: opens from the dots button; desktop: always visible) ---
  const muteIcon = document.getElementById('mute-icon');
  const muteLabel = document.getElementById('mute-label');
  const ICON_SOUND_ON = muteIcon.innerHTML;
  const ICON_SOUND_OFF = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M22 9l-6 6"/><path d="M16 9l6 6"/></svg>';

  function closeHeaderMenu() {
    headerActions.classList.remove('open');
    btnHeaderMenu.setAttribute('aria-expanded', 'false');
  }

  btnHeaderMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = headerActions.classList.toggle('open');
    btnHeaderMenu.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', (e) => {
    if (!headerActions.contains(e.target) && e.target !== btnHeaderMenu) closeHeaderMenu();
  });
  headerActions.addEventListener('click', () => closeHeaderMenu());

  function renderMuteButton(isMuted) {
    muteIcon.innerHTML = isMuted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    muteLabel.setAttribute('data-i18n', isMuted ? 'game.soundOn' : 'game.soundOff');
    muteLabel.textContent = isMuted ? t('game.soundOn') : t('game.soundOff');
  }

  btnMute.addEventListener('click', () => {
    const isMuted = sound.toggleMute();
    renderMuteButton(isMuted);
    showToast(isMuted ? t('game.soundOffToast') : t('game.soundOnToast'));
  });
  if (sound.isMuted) renderMuteButton(true);

  // The pop-up cards start right under the top bar, so we need to know how tall it is
  function syncHeaderHeight() {
    document.documentElement.style.setProperty('--hdr-h', gameHeader.offsetHeight + 'px');
  }
  if (window.ResizeObserver) new ResizeObserver(syncHeaderHeight).observe(gameHeader);
  window.addEventListener('resize', syncHeaderHeight);
  syncHeaderHeight();

  // --- Leave Room ---
  btnLeave.addEventListener('click', () => {
    if (confirm(t('dlg.confirmLeave'))) {
      window.location.reload();
    }
  });

  // --- Host Game Start ---
  btnStartGame.addEventListener('click', () => {
    btnStartGame.disabled = true;
    socket.emit('start_game', (res) => {
      btnStartGame.disabled = false;
      if (!res.success) {
        alert(res.error || t('dlg.startFail'));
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
        showToast(t('settings.saved'));
        settingsModal.classList.add('hidden');
      } else {
        alert(res?.error || t('settings.failed'));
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

  btnRedo.addEventListener('click', () => {
    if (isMyDrawingTurn) {
      socket.emit('canvas_redo');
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

  // --- Quick chat: tap a ready-made message and it is sent ---
  let quickChatWait = false;

  function closeQuickChat() {
    quickChatPanel.classList.add('hidden');
    btnQuickChat.setAttribute('aria-expanded', 'false');
  }

  function buildQuickChats() {
    quickChatPanel.innerHTML = '';
    for (let i = 0; i < 6; i++) {
      const text = t('quick.' + i);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'quick-chat-item';
      item.setAttribute('role', 'menuitem');
      item.textContent = text;
      item.addEventListener('click', () => {
        closeQuickChat();
        if (quickChatWait) return;
        chatManager.sendQuick(text);
        // short pause so nobody can flood the chat by tapping again and again
        quickChatWait = true;
        btnQuickChat.disabled = true;
        setTimeout(() => { quickChatWait = false; btnQuickChat.disabled = false; }, 3000);
      });
      quickChatPanel.appendChild(item);
    }
  }
  buildQuickChats();

  btnQuickChat.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = quickChatPanel.classList.toggle('hidden') === false;
    btnQuickChat.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  document.addEventListener('click', (e) => {
    if (!quickChatPanel.contains(e.target) && !btnQuickChat.contains(e.target)) closeQuickChat();
  });

  // --- Phase of the current turn: decides which small buttons are visible ---
  let turnPhase = 'idle'; // idle | selecting | drawing | ended
  let myReaction = null;

  function refreshTurnUI() {
    // like / dislike: only people who guess, only while the drawing is on
    const showReact = turnPhase === 'drawing' && !isMyDrawingTurn;
    reactBar.classList.toggle('hidden', !showReact);
    btnLike.disabled = !!myReaction;
    btnDislike.disabled = !!myReaction;
    btnLike.classList.toggle('chosen', myReaction === 'like');
    btnDislike.classList.toggle('chosen', myReaction === 'dislike');
    // quick chat is for guessers, not for the person who is drawing
    btnQuickChat.classList.toggle('hidden', turnPhase === 'drawing' && isMyDrawingTurn);
    if (turnPhase === 'drawing' && isMyDrawingTurn) closeQuickChat();
  }

  function sendReaction(type) {
    if (myReaction || turnPhase !== 'drawing' || isMyDrawingTurn) return;
    myReaction = type;
    socket.emit('react_drawing', type);
    refreshTurnUI();
  }
  btnLike.addEventListener('click', () => sendReaction('like'));
  btnDislike.addEventListener('click', () => sendReaction('dislike'));

  // --- Zoom button + one-time tip (phones) ---
  const zoomIcon = document.getElementById('zoom-icon');
  const zoomLabel = document.getElementById('zoom-label');
  const zoomTip = document.getElementById('zoom-tip');
  const ZOOM_IN_ICON = zoomIcon.innerHTML;
  const ZOOM_OUT_ICON = ZOOM_IN_ICON.replace(/<path d="M11 8v6"[^>]*>(<\/path>)?/, '');
  const isTouchScreen = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  let zoomTipTimer = null;

  drawingCanvas.onZoomChange = (zoomed) => {
    zoomIcon.innerHTML = zoomed ? ZOOM_OUT_ICON : ZOOM_IN_ICON;
    zoomLabel.textContent = zoomed ? t('game.zoomReset') : t('game.zoom');
    if (zoomed) hideZoomTip();
  };
  btnZoomReset.addEventListener('click', () => {
    if (drawingCanvas.scale > 1) drawingCanvas.resetZoom();
    else drawingCanvas.zoomIn(2);
  });

  function hideZoomTip() {
    clearTimeout(zoomTipTimer);
    zoomTip.classList.remove('show');
  }
  // show the tip the first 2 times a drawing starts on a touch screen
  function maybeShowZoomTip() {
    if (!isTouchScreen) return;
    let shown = 0;
    try { shown = parseInt(localStorage.getItem('bsZoomTip') || '0', 10) || 0; } catch (e) { /* storage blocked */ }
    if (shown >= 2) return;
    try { localStorage.setItem('bsZoomTip', String(shown + 1)); } catch (e) { /* storage blocked */ }
    zoomTip.classList.add('show');
    clearTimeout(zoomTipTimer);
    zoomTipTimer = setTimeout(hideZoomTip, 4500);
  }

  // --- Phones: keep the top bar on screen while the keyboard is open ---
  const isPhoneWidth = () => window.innerWidth <= 860;
  let keyboardTimer = null;
  function fitToVisibleArea() {
    const vv = window.visualViewport;
    if (!vv || !isPhoneWidth()) {
      gameView.style.height = '';
      gameView.style.top = '';
      return;
    }
    gameView.style.height = vv.height + 'px';
    gameView.style.top = vv.offsetTop + 'px';
    document.documentElement.style.setProperty('--vvh', vv.height + 'px');
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', fitToVisibleArea);
    window.visualViewport.addEventListener('scroll', fitToVisibleArea);
  }
  window.addEventListener('resize', fitToVisibleArea);
  // only while a game is on screen: the home page must scroll normally
  window.addEventListener('scroll', () => {
    if (!gameView.classList.contains('hidden') && window.scrollY) window.scrollTo(0, 0);
  });

  chatInput.addEventListener('focus', () => {
    clearTimeout(keyboardTimer);
    if (isPhoneWidth()) {
      gameView.classList.add('keyboard-open');
      setTimeout(() => { chatMessages.scrollTop = chatMessages.scrollHeight; }, 50);
    }
  });
  chatInput.addEventListener('blur', () => {
    // small delay: tapping "send" blurs the box first, and the layout must not jump under the finger
    clearTimeout(keyboardTimer);
    keyboardTimer = setTimeout(() => gameView.classList.remove('keyboard-open'), 350);
  });

  // --- "X is choosing a word" pop-up card for everybody except the drawer ---
  let lastPlayers = [];
  function showWaitingCard(drawerId, drawerName, secondsLeft) {
    waitingTitle.textContent = t('overlay.waitingNamed', { name: drawerName });
    waitingTimer.textContent = fmtSecs(secondsLeft);
    const drawer = lastPlayers.find(pl => pl.id === drawerId);
    waitingAvatar.innerHTML = drawer ? AvatarHelper.renderSVG(drawer.avatar, 72) : '';
    overlayWaiting.classList.remove('hidden');
  }

  // --- Player List UI Update ---
  function updatePlayerList(players) {
    lastPlayers = players;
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
      const nameText = document.createElement('span');
      nameText.className = 'player-name-text';
      nameText.textContent = t('game.playerRank', { n: idx + 1, name: p.nickname });
      nameRow.appendChild(nameText);

      const addBadge = (cls, svg) => {
        const b = document.createElement('span');
        b.className = `pbadge ${cls}`;
        b.innerHTML = svg;
        nameRow.appendChild(b);
      };
      const bs = (inner, fill) => `<svg viewBox="0 0 24 24" fill="${fill || 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
      if (p.isHost) addBadge('pbadge-host', bs('<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>', 'currentColor'));
      if (p.isDrawing) addBadge('pbadge-draw', bs('<path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/>'));
      if (p.hasGuessed) addBadge('pbadge-ok', bs('<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>'));

      const scoreRow = document.createElement('div');
      scoreRow.className = 'player-score-row';
      scoreRow.textContent = t('game.points', { n: p.score });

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
    playerSheetAction.textContent = isPrivate ? t('sheet.kick') : t('sheet.voteKick');
    playerSheetHint.textContent = isPrivate ? t('sheet.hintHost') : t('sheet.hintVote');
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
        alert(res.error || t('dlg.kickFail'));
      }
    });
  });

  // You were kicked out of the room
  socket.on('kicked', (data) => {
    alert((data && data.text) || t('dlg.kicked'));
    window.location.href = window.location.pathname;
  });

  // --- Socket.IO Event Handlers ---

  let lastOnline = 0;
  socket.on('connect', () => {
    myPlayerId = socket.id;
  });

  // Live number of players currently playing (shown on the home page)
  socket.on('online_count', (count) => {
    const el = document.getElementById('online-count');
    if (el) { lastOnline = count; el.textContent = I18N.num(count); }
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
    showToast(t('game.guessToast', { n: data.points }), 4000);
  });

  // Game Start & Rounds
  socket.on('game_started', (data) => {
    hostControlBar.classList.add('hidden');
    showToast(t('game.started'), 3000);
  });

  socket.on('round_starting', (data) => {
    headerRound.textContent = t('game.round', { a: data.round, b: data.totalRounds });
    headerWordCategory.textContent = '';
    headerWordHint.textContent = '_ _ _ _';

    turnPhase = 'selecting';
    myReaction = null;
    drawingCanvas.resetZoom();
    overlayTurnResult.classList.add('hidden');
    overlayGameOver.classList.add('hidden');
    // everybody except the drawer sees a pop-up while the drawer picks
    if (data.drawerId !== socket.id) {
      showWaitingCard(data.drawerId, data.drawerName, data.timeLimit || 15);
    } else {
      overlayWaiting.classList.add('hidden');
    }
    refreshTurnUI();
  });

  // Drawer word selection overlay
  let choiceInterval = null;
  const btnNewWords = document.getElementById('btn-new-words');
  const voteHelp = document.getElementById('vote-help');

  btnNewWords.addEventListener('click', () => {
    btnNewWords.disabled = true;
    socket.emit('request_new_words', (res) => {
      if (!res || !res.success) {
        btnNewWords.disabled = false;
        showToast((res && res.error) || t('dlg.newWordsFail'));
      }
    });
  });

  socket.on('choose_word', (data) => {
    isMyDrawingTurn = true;
    overlayWaiting.classList.add('hidden');
    drawingCanvas.isDrawingEnabled = false;
    overlayWordChoice.classList.remove('hidden');
    wordChoicesList.innerHTML = '';

    // "New Words" is allowed once per turn: the server tells us whether it is still available
    btnNewWords.classList.toggle('hidden', !data.newWordsAvailable);
    btnNewWords.disabled = false;

    let secLeft = data.timeLimit || 15;
    wordChoiceTimer.textContent = fmtSecs(secLeft);

    clearInterval(choiceInterval);
    choiceInterval = setInterval(() => {
      secLeft--;
      if (secLeft >= 0) wordChoiceTimer.textContent = fmtSecs(secLeft);
      if (secLeft <= 0) clearInterval(choiceInterval);
    }, 1000);

    let canVote = false;
    data.words.forEach(item => {
      const wrap = document.createElement('div');
      wrap.className = 'wc-item';

      const btn = document.createElement('button');
      btn.className = 'word-choice-btn';
      // textContent (not innerHTML): words can come from a room host's custom list
      const w = document.createElement('span'); w.className = 'wc-word'; w.textContent = item.word;
      const c = document.createElement('span'); c.className = 'wc-cat'; c.textContent = item.category;
      btn.appendChild(w); btn.appendChild(c);
      btn.addEventListener('click', () => {
        clearInterval(choiceInterval);
        overlayWordChoice.classList.add('hidden');
        socket.emit('choose_word', item.word);
      });
      wrap.appendChild(btn);

      // Only database words can be voted on (a host's custom words have no id)
      if (typeof item.id === 'number') {
        canVote = true;
        const vote = document.createElement('button');
        vote.type = 'button';
        vote.className = 'wc-vote';
        vote.textContent = t('overlay.hardVote');
        vote.addEventListener('click', () => {
          vote.disabled = true;
          socket.emit('vote_hard_word', item.word, myPlayerInfo.clientId, (res) => {
            if (res && (res.success || res.already)) {
              vote.textContent = t('overlay.voted');
              vote.classList.add('voted');
            } else {
              vote.disabled = false;
              showToast((res && res.error) || t('dlg.voteFail'));
            }
          });
        });
        wrap.appendChild(vote);
      }
      wordChoicesList.appendChild(wrap);
    });
    voteHelp.classList.toggle('hidden', !canVote);
  });

  // Drawer start drawing
  socket.on('start_drawing', (data) => {
    overlayWordChoice.classList.add('hidden');
    overlayWaiting.classList.add('hidden');
    isMyDrawingTurn = true;
    turnPhase = 'drawing';
    myReaction = null;
    drawingCanvas.resetZoom();
    refreshTurnUI();
    maybeShowZoomTip();
    drawingCanvas.isDrawingEnabled = true;
    drawerToolbar.classList.remove('hidden');

    headerWordHint.textContent = data.word;
    headerWordCategory.textContent = `(${data.category})`;
    clearInterval(choiceInterval);
    drawingCanvas.clear();
    sound.playTurnStart();
  });

  // Guessers start guessing
  socket.on('start_guessing', (data) => {
    overlayWordChoice.classList.add('hidden');
    overlayWaiting.classList.add('hidden');
    isMyDrawingTurn = false;
    turnPhase = 'drawing';
    myReaction = null;
    drawingCanvas.resetZoom();
    refreshTurnUI();
    maybeShowZoomTip();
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
    if (data.state === 'SELECTING_WORD' && !overlayWaiting.classList.contains('hidden')) {
      waitingTimer.textContent = fmtSecs(Math.max(0, data.timeLeft));
    }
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
    turnPhase = 'ended';
    overlayWaiting.classList.add('hidden');
    drawingCanvas.resetZoom();
    refreshTurnUI();

    const likes = data.likes || 0;
    const dislikes = data.dislikes || 0;
    turnResultLikes.classList.toggle('hidden', likes + dislikes === 0);
    turnResultLikes.textContent = t('overlay.likes', { a: I18N.num(likes), b: I18N.num(dislikes) });
    drawingCanvas.isDrawingEnabled = false;
    drawerToolbar.classList.add('hidden');

    overlayTurnResult.classList.remove('hidden');
    turnResultWord.textContent = data.word;
    turnResultCategory.textContent = t('overlay.category', { c: data.category });

    turnResultScores.innerHTML = '';
    data.scores.forEach(s => {
      const row = document.createElement('div');
      row.className = 'turn-score-row';
      const name = document.createElement('span');
      name.textContent = s.nickname;
      const gain = document.createElement('span');
      gain.className = s.turnScore > 0 ? 'score-gain-pos' : 'score-gain-zero';
      gain.textContent = s.turnScore > 0 ? `+${s.turnScore}` : t('game.zero');
      row.appendChild(name);
      row.appendChild(gain);
      turnResultScores.appendChild(row);
    });
  });

  // Game over
  socket.on('game_over', (data) => {
    turnPhase = 'idle';
    refreshTurnUI();
    overlayTurnResult.classList.add('hidden');
    overlayGameOver.classList.remove('hidden');
    sound.playVictory();

    podiumContainer.innerHTML = '';
    const medals = [t('game.rank1'), t('game.rank2'), t('game.rank3')];
    const colors = ['podium-gold', 'podium-silver', 'podium-bronze'];

    data.leaderboard.slice(0, 3).forEach((p, idx) => {
      const step = document.createElement('div');
      step.className = `podium-step ${colors[idx]}`;

      step.innerHTML = `<div class="podium-avatar">${AvatarHelper.renderSVG(p.avatar, 54)}</div>`;
      [['podium-medal', medals[idx]], ['podium-name', p.nickname], ['podium-score', t('game.points', { n: p.score })]].forEach(([cls, text]) => {
        const d = document.createElement('div'); d.className = cls; d.textContent = text; step.appendChild(d);
      });
      podiumContainer.appendChild(step);
    });
  });

  socket.on('return_to_lobby', () => {
    turnPhase = 'idle';
    refreshTurnUI();
    overlayGameOver.classList.add('hidden');
    headerWordHint.textContent = t('game.waitingForGame');
    headerWordCategory.textContent = '';
    drawingCanvas.clear();
  });

  socket.on('game_reset', (data) => {
    turnPhase = 'idle';
    isMyDrawingTurn = false;
    drawingCanvas.isDrawingEnabled = false;
    drawerToolbar.classList.add('hidden');
    overlayWaiting.classList.add('hidden');
    refreshTurnUI();
    alert(data.reason || t('game.gameStopped'));
    overlayGameOver.classList.add('hidden');
    overlayTurnResult.classList.add('hidden');
    overlayWordChoice.classList.add('hidden');
  });

  // Joined (or came back) while a game is running: show where the game is now
  socket.on('game_sync', (d) => {
    headerRound.textContent = t('game.round', { a: d.currentRound, b: d.totalRounds });
    headerTimer.textContent = `${d.timeLeft}s`;
    isMyDrawingTurn = d.drawerId === socket.id;
    myReaction = null;

    if (d.state === 'SELECTING_WORD') {
      turnPhase = 'selecting';
      headerWordHint.textContent = '_ _ _ _';
      headerWordCategory.textContent = '';
      if (!isMyDrawingTurn) showWaitingCard(d.drawerId, d.drawerName, d.timeLeft);
    } else if (d.state === 'DRAWING') {
      turnPhase = 'drawing';
      headerWordHint.textContent = d.wordHint || '';
      headerWordCategory.textContent = d.category ? `(${d.category})` : '';
      drawingCanvas.replayHistory(d.drawHistory);
    }
    refreshTurnUI();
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

  // ================= Language switching =================
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.addEventListener('click', () => {
      if (currentRoom) return; // inside a room the language is fixed by the room
      I18N.setLang(b.dataset.lang, true);
    });
  });

  // Everything that is built from JavaScript is refreshed when the language changes
  I18N.onChange((lang) => {
    I18N.syncUrl();
    socket.auth = { lang };
    buildQuickChats();
    renderMuteButton(sound.isMuted);
    const el = document.getElementById('online-count');
    if (el) el.textContent = I18N.num(lastOnline);
    if (nickIsAuto) {   // an automatic nickname follows the language
      myPlayerInfo.nickname = getRandomName();
      nickInput.value = myPlayerInfo.nickname;
    }
    if (currentRoom) updatePlayerList(lastPlayers);
    if (window.AnnouncementBar) window.AnnouncementBar.render();
  });
  I18N.syncUrl();
  const initialOnline = document.getElementById('online-count');
  if (initialOnline) initialOnline.textContent = I18N.num(0);
  if (nickIsAuto) { myPlayerInfo.nickname = getRandomName(); nickInput.value = myPlayerInfo.nickname; }

  // The "Joe" in the footer is the secret door to the admin login page.
  // It is NOT security: the dashboard itself still needs the password.
  const joe = document.getElementById('joe-link');
  if (joe) {
    const openAdmin = () => { window.location.href = '/admin'; };
    joe.addEventListener('click', openAdmin);
    joe.addEventListener('keydown', (e) => { if (e.key === 'Enter') openAdmin(); });
  }
});
