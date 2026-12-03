-- BanglaScribble schema, version 1

CREATE TABLE IF NOT EXISTS words (
  id             SERIAL PRIMARY KEY,
  language       TEXT NOT NULL CHECK (language IN ('bn','en')),
  word           TEXT NOT NULL,
  word_key       TEXT NOT NULL,                 -- normalised form, used to prevent duplicates
  category       TEXT NOT NULL DEFAULT '',
  difficulty     TEXT NOT NULL DEFAULT 'easy' CHECK (difficulty IN ('easy','medium','hard')),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','hidden')),
  hidden_reason  TEXT,                          -- 'votes' or 'admin'
  hidden_at      TIMESTAMPTZ,
  hard_votes     INTEGER NOT NULL DEFAULT 0,
  offered_count  INTEGER NOT NULL DEFAULT 0,
  selected_count INTEGER NOT NULL DEFAULT 0,
  guessed_count  INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (language, word_key)
);
CREATE INDEX IF NOT EXISTS words_lang_status_idx ON words (language, status);
CREATE INDEX IF NOT EXISTS words_votes_idx ON words (hard_votes DESC);

-- One row per (word, browser). The primary key is what stops repeat votes.
CREATE TABLE IF NOT EXISTS word_votes (
  word_id    INTEGER NOT NULL REFERENCES words(id) ON DELETE CASCADE,
  voter_hash TEXT NOT NULL,                     -- sha256 of the anonymous browser id, never the raw id
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (word_id, voter_hash)
);

CREATE TABLE IF NOT EXISTS feedback (
  id              SERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  email           TEXT,
  phone           TEXT,
  message         TEXT NOT NULL,
  screenshot      BYTEA,
  screenshot_mime TEXT,
  status          TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','done')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_created_idx ON feedback (created_at DESC);

CREATE TABLE IF NOT EXISTS announcements (
  id         SERIAL PRIMARY KEY,
  text_bn    TEXT NOT NULL DEFAULT '',
  text_en    TEXT NOT NULL DEFAULT '',
  active     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS games (
  id           SERIAL PRIMARY KEY,
  language     TEXT NOT NULL,
  is_private   BOOLEAN NOT NULL DEFAULT FALSE,
  players      INTEGER NOT NULL DEFAULT 0,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS games_started_idx ON games (started_at);

CREATE TABLE IF NOT EXISTS activity_log (
  id         SERIAL PRIMARY KEY,
  type       TEXT NOT NULL,
  detail     TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
