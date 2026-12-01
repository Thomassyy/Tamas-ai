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


-- Server-authoritative XAUUSD paper-trading lifecycle and outcome learning.
CREATE TABLE IF NOT EXISTS paper_trades (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  signal_id TEXT NOT NULL,
  symbol TEXT NOT NULL CHECK (symbol = 'XAUUSD'),
  direction TEXT NOT NULL CHECK (direction IN ('BUY', 'SELL')),
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'CLOSED')),
  entry_time TIMESTAMPTZ NOT NULL,
  entry_price NUMERIC NOT NULL,
  stop_loss NUMERIC NOT NULL,
  take_profit NUMERIC NOT NULL,
  risk_percent NUMERIC NOT NULL CHECK (risk_percent > 0 AND risk_percent <= 5),
  estimated_lots NUMERIC,
  ema20 NUMERIC NOT NULL,
  ema50 NUMERIC NOT NULL,
  rsi14 NUMERIC NOT NULL,
  atr14 NUMERIC NOT NULL,
  confidence NUMERIC NOT NULL DEFAULT 0,
  strategy_version TEXT NOT NULL,
  exit_time TIMESTAMPTZ,
  exit_price NUMERIC,
  outcome TEXT CHECK (outcome IN ('SL', 'TP')),
  r_multiple NUMERIC,
  ambiguous_bar BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(owner_id, signal_id)
);
CREATE INDEX IF NOT EXISTS paper_trades_owner_status_idx
  ON paper_trades(owner_id, status, entry_time DESC);

CREATE TABLE IF NOT EXISTS paper_learning_state (
  owner_id TEXT PRIMARY KEY REFERENCES app_users(owner_id) ON DELETE CASCADE,
  closed_count INTEGER NOT NULL DEFAULT 0,
  win_count INTEGER NOT NULL DEFAULT 0,
  loss_count INTEGER NOT NULL DEFAULT 0,
  cumulative_r NUMERIC NOT NULL DEFAULT 0,
  confidence_adjustment NUMERIC NOT NULL DEFAULT 0,
  last_learning_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS paper_learning_audit (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES app_users(owner_id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  event_data JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS paper_learning_audit_owner_created_idx
  ON paper_learning_audit(owner_id, created_at DESC);
