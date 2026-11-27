-- VOLT FIT AI — D1 schema, part 6: media, notifications, achievements, sync, audit, config.

CREATE TABLE media_files (
  id            TEXT PRIMARY KEY,
  owner_id      TEXT REFERENCES users (id) ON DELETE CASCADE,  -- NULL = public catalog asset
  visibility    TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  bucket_key    TEXT NOT NULL UNIQUE,
  purpose       TEXT NOT NULL CHECK (purpose IN ('exercise_media', 'recipe_image', 'avatar', 'body_photo', 'ai_input', 'technique_video', 'export', 'backup')),
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  sha256        TEXT,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'deleted')),
  expires_at    TEXT,                   -- temporary files (AI inputs, exports)
  created_at    TEXT NOT NULL,
  deleted_at    TEXT,
  CHECK (visibility = 'public' OR owner_id IS NOT NULL)
);
CREATE INDEX media_files_owner_idx ON media_files (owner_id, purpose);
CREATE INDEX media_files_expiry_idx ON media_files (expires_at) WHERE expires_at IS NOT NULL AND status <> 'deleted';

CREATE TABLE notification_preferences (
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category     TEXT NOT NULL CHECK (category IN ('workout', 'water', 'measurements', 'rest_timer', 'meals', 'weekly_report', 'custom', 'achievements')),
  enabled      INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  schedule_json TEXT CHECK (schedule_json IS NULL OR json_valid(schedule_json)),
  quiet_start  TEXT CHECK (quiet_start IS NULL OR quiet_start GLOB '[0-2][0-9]:[0-5][0-9]'),
  quiet_end    TEXT CHECK (quiet_end IS NULL OR quiet_end GLOB '[0-2][0-9]:[0-5][0-9]'),
  updated_at   TEXT NOT NULL,
  PRIMARY KEY (user_id, category)
);

CREATE TABLE scheduled_notifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  category     TEXT NOT NULL,
  -- Generic, non-sensitive text by default (no health details on the lock screen).
  title        TEXT NOT NULL,
  body         TEXT NOT NULL,
  send_at      TEXT NOT NULL,           -- UTC, computed from the user's timezone
  status       TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'sent', 'cancelled', 'failed')),
  created_at   TEXT NOT NULL,
  sent_at      TEXT
);
CREATE INDEX scheduled_notifications_due_idx ON scheduled_notifications (status, send_at);

CREATE TABLE push_tokens (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token       TEXT NOT NULL UNIQUE,
  platform    TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  created_at  TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  revoked_at  TEXT
);
CREATE INDEX push_tokens_user_idx ON push_tokens (user_id);

CREATE TABLE achievements (
  id          TEXT PRIMARY KEY,         -- slug, e.g. 'first_workout'
  category    TEXT NOT NULL CHECK (category IN ('workout', 'consistency', 'program', 'personal_record', 'journal', 'habit', 'mastery', 'custom')),
  title_ru    TEXT NOT NULL,
  title_en    TEXT NOT NULL,
  description_ru TEXT NOT NULL,
  description_en TEXT NOT NULL,
  criteria_json TEXT NOT NULL CHECK (json_valid(criteria_json)),
  sort_order  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE user_achievements (
  user_id        TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL REFERENCES achievements (id),
  achieved_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, achievement_id)
);

CREATE TABLE feature_flags (
  key         TEXT PRIMARY KEY,
  enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  rules_json  TEXT CHECK (rules_json IS NULL OR json_valid(rules_json)),
  updated_by  TEXT REFERENCES users (id) ON DELETE SET NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE app_configurations (
  key         TEXT PRIMARY KEY,
  value_json  TEXT NOT NULL CHECK (json_valid(value_json)),
  updated_by  TEXT REFERENCES users (id) ON DELETE SET NULL,
  updated_at  TEXT NOT NULL
);

CREATE TABLE audit_logs (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT REFERENCES users (id) ON DELETE SET NULL,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  -- Never contains secrets, tokens, photos or health details.
  details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
  request_id  TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_id, created_at);
CREATE INDEX audit_logs_created_idx ON audit_logs (created_at);

-- Server-side change feed for cursor-based pull sync. seq is the monotonic cursor.
CREATE TABLE sync_changes (
  seq         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  entity      TEXT NOT NULL,
  entity_id   TEXT NOT NULL,
  version     INTEGER NOT NULL,
  op          TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  change_id   TEXT,                     -- client changeId that produced it (NULL for server-originated)
  created_at  TEXT NOT NULL
);
CREATE INDEX sync_changes_user_seq_idx ON sync_changes (user_id, seq);
CREATE INDEX sync_changes_entity_idx ON sync_changes (user_id, entity, entity_id);
-- A client change is applied at most once (idempotent push).
CREATE UNIQUE INDEX sync_changes_change_uq ON sync_changes (user_id, change_id) WHERE change_id IS NOT NULL;

-- Unresolved conflicts: both versions are kept until the user chooses.
CREATE TABLE sync_conflicts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  entity        TEXT NOT NULL,
  entity_id     TEXT NOT NULL,
  change_id     TEXT NOT NULL,
  client_data_json TEXT CHECK (client_data_json IS NULL OR json_valid(client_data_json)),
  server_version INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  created_at    TEXT NOT NULL,
  resolved_at   TEXT
);
CREATE INDEX sync_conflicts_user_idx ON sync_conflicts (user_id, status);

-- Idempotency for mutating requests and sync changes.
CREATE TABLE idempotency_keys (
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  key           TEXT NOT NULL,
  request_hash  TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  status_code   INTEGER NOT NULL,
  created_at    TEXT NOT NULL,
  expires_at    TEXT NOT NULL,
  PRIMARY KEY (user_id, key)
);
CREATE INDEX idempotency_keys_expiry_idx ON idempotency_keys (expires_at);

-- Fixed-window rate limit counters (strongly consistent, unlike KV).
CREATE TABLE rate_limits (
  bucket      TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count       INTEGER NOT NULL,
  PRIMARY KEY (bucket, window_start)
);

CREATE TABLE support_feedback (
  id          TEXT PRIMARY KEY,
  user_id     TEXT REFERENCES users (id) ON DELETE SET NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('bug', 'feature', 'content', 'account_deletion', 'other')),
  message     TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 5000),
  contact_email TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'closed')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);
CREATE INDEX support_feedback_status_idx ON support_feedback (status, created_at);

CREATE TABLE account_deletion_requests (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'cancelled')),
  requested_at TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  completed_at TEXT
);
CREATE UNIQUE INDEX account_deletion_pending_uq ON account_deletion_requests (user_id) WHERE status IN ('pending', 'processing');
