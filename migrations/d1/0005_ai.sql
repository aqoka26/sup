-- VOLT FIT AI — D1 schema, part 5: AI conversations, memory, jobs, usage and budgets.

CREATE TABLE ai_conversations (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       TEXT NOT NULL DEFAULT '' CHECK (length(title) <= 120),
  -- Rolling summary of older messages to limit context size.
  summary     TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ai_conversations_user_idx ON ai_conversations (user_id, updated_at);

CREATE TABLE ai_messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations (id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
  content         TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(attachments_json)),
  model           TEXT,
  status          TEXT NOT NULL DEFAULT 'complete' CHECK (status IN ('streaming', 'complete', 'stopped', 'error')),
  created_at      TEXT NOT NULL
);
CREATE INDEX ai_messages_conversation_idx ON ai_messages (conversation_id, created_at);

CREATE TABLE ai_memory (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category    TEXT NOT NULL CHECK (category IN ('food_preference', 'favorite_exercise', 'disliked_exercise', 'limitation', 'training_preference', 'custom_goal', 'confirmed_fact')),
  content     TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 500),
  -- Memory is only stored after explicit user confirmation.
  confirmed_at TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX ai_memory_user_idx ON ai_memory (user_id, category);

CREATE TABLE ai_jobs (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('food_photo', 'label_photo', 'video_technique', 'workout_plan', 'meal_plan', 'fridge', 'progress_report', 'voice_parse')),
  status        TEXT NOT NULL CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled')),
  input_media_id TEXT,
  result_json   TEXT CHECK (result_json IS NULL OR json_valid(result_json)),
  error_code    TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  finished_at   TEXT
);
CREATE INDEX ai_jobs_user_idx ON ai_jobs (user_id, created_at);
CREATE INDEX ai_jobs_status_idx ON ai_jobs (status, updated_at);
CREATE UNIQUE INDEX ai_jobs_idem_uq ON ai_jobs (user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- Per-request usage ledger. reserved_* is written before the call, actual_* after.
CREATE TABLE ai_usage (
  id                 TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  feature            TEXT NOT NULL CHECK (feature IN ('chat', 'food_photo', 'label_photo', 'video_technique', 'workout_plan', 'meal_plan', 'fridge', 'progress_report', 'voice_parse')),
  model              TEXT NOT NULL,
  status             TEXT NOT NULL CHECK (status IN ('reserved', 'committed', 'released')),
  reserved_cost_micros INTEGER NOT NULL CHECK (reserved_cost_micros >= 0),
  actual_cost_micros INTEGER CHECK (actual_cost_micros IS NULL OR actual_cost_micros >= 0),
  input_tokens       INTEGER,
  output_tokens      INTEGER,
  usage_date         TEXT NOT NULL,      -- UTC date for budget windows
  created_at         TEXT NOT NULL,
  finalized_at       TEXT
);
CREATE INDEX ai_usage_user_date_idx ON ai_usage (user_id, usage_date);
CREATE INDEX ai_usage_date_idx ON ai_usage (usage_date);

-- Per-user overrides of technical limits (NULL = use global default from app_configurations).
CREATE TABLE ai_usage_limits (
  user_id              TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  daily_requests       INTEGER,
  daily_photo_analyses INTEGER,
  daily_video_analyses INTEGER,
  daily_budget_micros  INTEGER,
  monthly_budget_micros INTEGER,
  max_concurrent_jobs  INTEGER,
  updated_by           TEXT REFERENCES users (id) ON DELETE SET NULL,
  updated_at           TEXT NOT NULL
);

CREATE TABLE ai_prompt_versions (
  id          TEXT PRIMARY KEY,
  prompt_key  TEXT NOT NULL CHECK (prompt_key IN ('FITNESS_COACH', 'FOOD_VISION', 'WORKOUT_PLAN_GENERATOR', 'MEAL_PLAN_GENERATOR', 'VIDEO_TECHNIQUE_ANALYZER', 'PROGRESS_ANALYZER', 'FRIDGE_ANALYZER', 'VOICE_COMMAND_PARSER')),
  version     INTEGER NOT NULL,
  content     TEXT NOT NULL,
  is_active   INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  created_by  TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  UNIQUE (prompt_key, version)
);
CREATE UNIQUE INDEX ai_prompt_versions_active_uq ON ai_prompt_versions (prompt_key) WHERE is_active = 1;

CREATE TABLE ai_model_configs (
  id          TEXT PRIMARY KEY,
  task        TEXT NOT NULL UNIQUE CHECK (task IN ('chat', 'vision', 'video', 'structured', 'complex')),
  model_id    TEXT NOT NULL,
  -- Price per 1M tokens, in micro-USD, for cost estimation.
  input_price_micros  INTEGER NOT NULL DEFAULT 0,
  output_price_micros INTEGER NOT NULL DEFAULT 0,
  enabled     INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  updated_by  TEXT REFERENCES users (id) ON DELETE SET NULL,
  updated_at  TEXT NOT NULL
);

-- Changes proposed by AI tools. Never applied without explicit user confirmation.
CREATE TABLE ai_proposed_actions (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES ai_conversations (id) ON DELETE SET NULL,
  action_type     TEXT NOT NULL CHECK (action_type IN ('workout_plan', 'meal_plan', 'food_entry', 'goal_update', 'memory_entry')),
  payload_json    TEXT NOT NULL CHECK (json_valid(payload_json)),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'expired', 'failed')),
  result_ref      TEXT,
  created_at      TEXT NOT NULL,
  decided_at      TEXT,
  expires_at      TEXT NOT NULL
);
CREATE INDEX ai_proposed_actions_user_idx ON ai_proposed_actions (user_id, status);
