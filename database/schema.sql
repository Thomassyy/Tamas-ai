-- TAMÁS AI persistent storage schema (PostgreSQL)
-- Apply once to the dedicated Render PostgreSQL database.
-- All records are scoped by owner_id; the API must authenticate before querying.

CREATE TABLE IF NOT EXISTS app_users (
  owner_id TEXT PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT 'Új beszélgetés',
  mode TEXT NOT NULL DEFAULT 'general',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS conversations_owner_updated_idx
  ON conversations(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS conversation_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'model')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attachment_meta JSONB
);
CREATE INDEX IF NOT EXISTS conversation_messages_owner_conversation_idx
  ON conversation_messages(owner_id, conversation_id, created_at);

CREATE TABLE IF NOT EXISTS personal_memories (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  memory_key TEXT NOT NULL,
  memory_value TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  source_conversation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_id, memory_key)
);
CREATE INDEX IF NOT EXISTS personal_memories_owner_category_idx
  ON personal_memories(owner_id, category);

CREATE TABLE IF NOT EXISTS xau_trades (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  trade_data JSONB NOT NULL,
  trade_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS xau_trades_owner_date_idx
  ON xau_trades(owner_id, trade_date DESC);

CREATE TABLE IF NOT EXISTS trading_lessons (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  lesson_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS trading_lessons_owner_created_idx
  ON trading_lessons(owner_id, created_at DESC);

CREATE TABLE IF NOT EXISTS app_preferences (
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  preference_key TEXT NOT NULL,
  preference_value JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(owner_id, preference_key)
);
