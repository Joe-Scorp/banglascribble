// server/config.js
// All configuration comes from environment variables. Nothing secret lives in the source code.
module.exports = {
  PORT: process.env.PORT || 3000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  // Neon / any PostgreSQL connection string. If missing, the game runs in read-only "seed" mode.
  DATABASE_URL: process.env.DATABASE_URL || '',
  // Set to "disable" only for a local database that has no SSL.
  DATABASE_SSL: (process.env.DATABASE_SSL || '').toLowerCase(),
  // Initial admin password (can later be changed from the dashboard, which stores a hash in the DB).
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || '',
  // Random long string. Used to hash browser ids and sign cookies. Set it on Render.
  SESSION_SECRET: process.env.SESSION_SECRET || '',
  // How many different browsers must vote before a word is hidden.
  DEFAULT_HARD_VOTE_THRESHOLD: 3,
  ADMIN_SESSION_HOURS: 12
};
