// test/gameplayTest.js
// Automated test script to verify server, socket connections, matchmaking, drawing and guessing

const { io: Client } = require('socket.io-client');
const http = require('http');

async function runTests() {
  console.log('--- Starting BanglaScribble Automated Integration Test ---');

  // Verify HTTP endpoint
  const infoPromise = new Promise((resolve, reject) => {
    http.get('http://localhost:3000/api/info', (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve(JSON.parse(data)));
    }).on('error', reject);
  });

  const info = await infoPromise;
  console.log('✓ /api/info verified:', info);

  if (info.totalWords < 500) {
    throw new Error(`Expected at least 500 words, got ${info.totalWords}`);
  }
  console.log(`✓ Bengali vocabulary verified: ${info.totalWords} words loaded across ${info.categories.length} categories.`);

  // Connect Player 1 (Host)
  const p1Socket = Client('http://localhost:3000', { reconnection: false });
  const p2Socket = Client('http://localhost:3000', { reconnection: false });

  await new Promise((resolve) => {
    let connected = 0;
    p1Socket.on('connect', () => { if (++connected === 2) resolve(); });
    p2Socket.on('connect', () => { if (++connected === 2) resolve(); });
  });
  console.log('✓ Both test players connected to Socket.IO server.');

  // Player 1 creates private room
  const createRes = await new Promise((resolve) => {
    p1Socket.emit('create_private', {
      nickname: 'অনন্যা (হোস্ট)',
      avatar: { color: '#ef4444', eyes: 0, mouth: 0 }
    }, resolve);
  });

  if (!createRes.success || !createRes.roomId) {
    throw new Error('Failed to create private room');
  }
  const roomId = createRes.roomId;
  console.log(`✓ Private room created successfully! Code: ${roomId}, IsHost: ${createRes.isHost}`);

  // Player 2 joins room with code
  const joinRes = await new Promise((resolve) => {
    p2Socket.emit('join_room', {
      roomId: roomId,
      nickname: 'রাকিব (গেমিং)',
      avatar: { color: '#3b82f6', eyes: 1, mouth: 1 }
    }, resolve);
  });

  if (!joinRes.success) {
    throw new Error(`Player 2 failed to join: ${joinRes.error}`);
  }
  console.log(`✓ Player 2 joined room ${roomId} successfully! Total players: ${joinRes.players.length}`);

  // Host starts game
  const startRes = await new Promise((resolve) => {
    p1Socket.emit('start_game', resolve);
  });
  if (!startRes.success) {
    throw new Error(`Game start failed: ${startRes.error}`);
  }
  console.log('✓ Game started by host!');

  // Wait for word choice event on drawer
  const drawerInfo = await new Promise((resolve) => {
    p1Socket.on('choose_word', (data) => resolve({ drawer: p1Socket, guesser: p2Socket, data }));
    p2Socket.on('choose_word', (data) => resolve({ drawer: p2Socket, guesser: p1Socket, data }));
  });

  console.log(`✓ Drawer received 3 word choices:`, drawerInfo.data.words.map(w => `${w.word} (${w.category})`));
  const chosenWordObj = drawerInfo.data.words[0];
  const targetWord = chosenWordObj.word;

  // Drawer selects first word
  drawerInfo.drawer.emit('choose_word', targetWord);
  console.log(`✓ Drawer selected word: "${targetWord}"`);

  // Wait for start_guessing on guesser and test drawing sync
  await new Promise((resolve) => {
    drawerInfo.guesser.on('start_guessing', (data) => {
      console.log(`✓ Guesser received masked hint: "${data.hintMask}" [${data.category} - ${data.letterCount}]`);
      resolve();
    });
  });

  // Test stroke synchronization
  const strokeData = { fromX: 10, fromY: 10, toX: 50, toY: 50, color: '#ff0000', size: 5 };
  const strokePromise = new Promise((resolve) => {
    drawerInfo.guesser.on('draw_stroke', (received) => {
      if (received.color === '#ff0000' && received.toX === 50) {
        console.log('✓ Real-time drawing stroke synchronized to guesser!');
        resolve();
      }
    });
  });
  drawerInfo.drawer.emit('draw_stroke', strokeData);
  await strokePromise;

  // Guesser submits correct guess
  const guessPromise = new Promise((resolve) => {
    drawerInfo.guesser.on('guess_success', (data) => {
      console.log(`✓ Guesser successfully guessed the word "${targetWord}"! Points awarded: +${data.points}`);
      resolve();
    });
  });

  drawerInfo.guesser.emit('chat_message', targetWord);
  await guessPromise;

  console.log('--- ALL INTEGRATION TESTS PASSED! ---');

  p1Socket.disconnect();
  p2Socket.disconnect();
  process.exit(0);
}

runTests().catch(err => {
  console.error('❌ Test failed with error:', err);
  process.exit(1);
});
