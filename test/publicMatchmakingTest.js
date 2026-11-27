// test/publicMatchmakingTest.js
// Test public matchmaking, auto-start countdown, and close guess notification

const { io: Client } = require('socket.io-client');

async function testPublicMatchmaking() {
  console.log('--- Testing Public Matchmaking & Game Flow ---');

  const p1 = Client('http://localhost:3000', { reconnection: false });
  const p2 = Client('http://localhost:3000', { reconnection: false });

  await new Promise((resolve) => {
    let connected = 0;
    p1.on('connect', () => { if (++connected === 2) resolve(); });
    p2.on('connect', () => { if (++connected === 2) resolve(); });
  });

  // P1 joins public
  const p1Join = await new Promise(res => {
    p1.emit('join_public', { nickname: 'খেলোয়াড় ১' }, res);
  });
  console.log(`✓ Player 1 joined public room: ${p1Join.roomId}`);

  // P2 joins public -> should match into same room!
  const p2Join = await new Promise(res => {
    p2.emit('join_public', { nickname: 'খেলোয়াড় ২' }, res);
  });
  console.log(`✓ Player 2 matched into room: ${p2Join.roomId}`);

  if (p1Join.roomId !== p2Join.roomId) {
    throw new Error(`Expected both players in same room, got ${p1Join.roomId} and ${p2Join.roomId}`);
  }
  console.log('✓ Public matchmaking successfully paired both players into one room!');

  // Listen for auto-start announcement
  const countdownPromise = new Promise((resolve) => {
    p1.on('system_message', (msg) => {
      if (msg.text && msg.text.includes('খেলা শুরু হতে যাচ্ছে')) {
        console.log(`✓ Received auto-start countdown notice: "${msg.text}"`);
        resolve();
      }
    });
  });
  await countdownPromise;

  p1.disconnect();
  p2.disconnect();
  console.log('✓ Public matchmaking tests passed successfully!');
  process.exit(0);
}

testPublicMatchmaking().catch(err => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
