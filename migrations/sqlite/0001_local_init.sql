-- VOLT FIT AI — local SQLite schema (expo-sqlite), v1.
-- The mobile app opens one database file per account (volt_<accountScope>.db), which
-- isolates local data of different accounts; a guest uses scope 'guest'.
-- Every syncable row carries:
--   version      — last server version the row is based on (0 = never synced)
--   sync_status  — synced | pending | syncing | failed | conflict
--   updated_at / deleted_at — local edit time and tombstone.
-- Writes to a syncable table and the matching outbox row happen in one transaction.

CREATE TABLE schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE profile (
  id                    TEXT PRIMARY KEY,
  display_name          TEXT NOT NULL DEFAULT '',
  birth_date            TEXT,
  bmr_sex               TEXT CHECK (bmr_sex IN ('male', 'female')),
  height_cm             REAL,
  current_weight_kg     REAL,
  target_weight_kg      REAL,
  activity_level        TEXT,
  experience_level      TEXT,
  training_location     TEXT,
  training_days_per_week INTEGER,
  session_duration_min  INTEGER,
  equipment_json        TEXT NOT NULL DEFAULT '[]',
  food_preferences_json TEXT NOT NULL DEFAULT '[]',
  allergies_json        TEXT NOT NULL DEFAULT '[]',
  dietary_restrictions_json TEXT NOT NULL DEFAULT '[]',
  injuries_json         TEXT NOT NULL DEFAULT '[]',
  sleep_target_hours    REAL,
  unit_system           TEXT NOT NULL DEFAULT 'metric',
  locale                TEXT NOT NULL DEFAULT 'ru',
  timezone              TEXT NOT NULL DEFAULT 'UTC',
  onboarding_completed_at TEXT,
  version               INTEGER NOT NULL DEFAULT 0,
  sync_status           TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at            TEXT NOT NULL,
  deleted_at            TEXT
);

CREATE TABLE user_goals (
  id              TEXT PRIMARY KEY,
  goal_type       TEXT NOT NULL,
  calories        INTEGER NOT NULL,
  protein_g       INTEGER NOT NULL,
  fat_g           INTEGER NOT NULL,
  carbs_g         INTEGER NOT NULL,
  water_ml        INTEGER NOT NULL,
  manual_calories INTEGER NOT NULL DEFAULT 0,
  is_active       INTEGER NOT NULL DEFAULT 1,
  started_at      TEXT NOT NULL,
  version         INTEGER NOT NULL DEFAULT 0,
  sync_status     TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);

CREATE TABLE water_entries (
  id          TEXT PRIMARY KEY,
  local_date  TEXT NOT NULL,
  amount_ml   INTEGER NOT NULL CHECK (amount_ml BETWEEN 1 AND 5000),
  consumed_at TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX water_entries_date_idx ON water_entries (local_date) WHERE deleted_at IS NULL;

CREATE TABLE body_measurements (
  id          TEXT PRIMARY KEY,
  local_date  TEXT NOT NULL,
  measured_at TEXT NOT NULL,
  note        TEXT,
  source      TEXT NOT NULL DEFAULT 'manual',
  -- Metric values are synced together with the measurement as one JSON document.
  values_json TEXT NOT NULL DEFAULT '[]',
  version     INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX body_measurements_date_idx ON body_measurements (local_date);

CREATE TABLE food_entries (
  id              TEXT PRIMARY KEY,
  local_date      TEXT NOT NULL,
  meal_type_id    TEXT NOT NULL,
  product_id      TEXT,
  user_product_id TEXT,
  recipe_id       TEXT,
  name            TEXT NOT NULL,
  amount          REAL NOT NULL,
  unit            TEXT NOT NULL,
  calories        REAL,
  protein_g       REAL,
  fat_g           REAL,
  carbs_g         REAL,
  fiber_g         REAL,
  sugar_g         REAL,
  salt_g          REAL,
  saturated_fat_g REAL,
  source          TEXT NOT NULL,
  is_estimate     INTEGER NOT NULL DEFAULT 0,
  eaten_at        TEXT NOT NULL,
  version         INTEGER NOT NULL DEFAULT 0,
  sync_status     TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX food_entries_date_idx ON food_entries (local_date) WHERE deleted_at IS NULL;

CREATE TABLE workout_sessions (
  id              TEXT PRIMARY KEY,
  program_day_id  TEXT,
  name            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('active', 'completed', 'abandoned')),
  local_date      TEXT NOT NULL,
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  paused_total_ms INTEGER NOT NULL DEFAULT 0,
  perceived_difficulty INTEGER,
  bodyweight_kg   REAL,
  notes           TEXT,
  -- Active workout UI state (current exercise, rest timer end timestamp) for crash recovery.
  ui_state_json   TEXT,
  version         INTEGER NOT NULL DEFAULT 0,
  sync_status     TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX workout_sessions_date_idx ON workout_sessions (local_date);
CREATE UNIQUE INDEX workout_sessions_one_active_uq ON workout_sessions (status) WHERE status = 'active' AND deleted_at IS NULL;

CREATE TABLE workout_session_exercises (
  id               TEXT PRIMARY KEY,
  session_id       TEXT NOT NULL REFERENCES workout_sessions (id) ON DELETE CASCADE,
  exercise_id      TEXT,
  user_exercise_id TEXT,
  sort_order       INTEGER NOT NULL,
  superset_group   INTEGER,
  rep_min          INTEGER,
  rep_max          INTEGER,
  rest_sec         INTEGER,
  notes            TEXT,
  version          INTEGER NOT NULL DEFAULT 0,
  sync_status      TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE INDEX wse_session_idx ON workout_session_exercises (session_id, sort_order);

CREATE TABLE workout_sets (
  id                  TEXT PRIMARY KEY,
  session_exercise_id TEXT NOT NULL REFERENCES workout_session_exercises (id) ON DELETE CASCADE,
  set_index           INTEGER NOT NULL,
  set_type            TEXT NOT NULL,
  load_type           TEXT NOT NULL,
  weight_kg           REAL,
  reps                INTEGER,
  duration_sec        INTEGER,
  distance_m          REAL,
  rpe                 REAL,
  rir                 INTEGER,
  unilateral          INTEGER NOT NULL DEFAULT 0,
  completed           INTEGER NOT NULL DEFAULT 0,
  completed_at        TEXT,
  version             INTEGER NOT NULL DEFAULT 0,
  sync_status         TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT
);
CREATE INDEX workout_sets_exercise_idx ON workout_sets (session_exercise_id, set_index);

CREATE TABLE recovery_entries (
  id            TEXT PRIMARY KEY,
  local_date    TEXT NOT NULL,
  sleep_quality INTEGER,
  fatigue       INTEGER,
  stress        INTEGER,
  soreness      INTEGER,
  readiness     INTEGER,
  notes         TEXT,
  version       INTEGER NOT NULL DEFAULT 0,
  sync_status   TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX recovery_entries_date_idx ON recovery_entries (local_date);

-- Read-only caches of server catalogs (exercises, products, recipes) for offline use.
CREATE TABLE exercise_cache (
  id          TEXT PRIMARY KEY,
  data_json   TEXT NOT NULL,
  name_search TEXT NOT NULL,             -- lower-cased ru+en names for LIKE search
  primary_muscle_id TEXT NOT NULL,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  last_viewed_at TEXT,
  server_updated_at TEXT NOT NULL
);
CREATE INDEX exercise_cache_muscle_idx ON exercise_cache (primary_muscle_id);

CREATE TABLE product_cache (
  id          TEXT PRIMARY KEY,
  gtin14      TEXT,
  data_json   TEXT NOT NULL,
  name_search TEXT NOT NULL,
  is_favorite INTEGER NOT NULL DEFAULT 0,
  last_used_at TEXT,
  fetched_at  TEXT NOT NULL
);
CREATE INDEX product_cache_gtin_idx ON product_cache (gtin14);
CREATE INDEX product_cache_recent_idx ON product_cache (last_used_at);

-- Outbox: one row per local change awaiting push. change_id is the idempotency key.
CREATE TABLE outbox (
  change_id         TEXT PRIMARY KEY,
  entity            TEXT NOT NULL,
  entity_id         TEXT NOT NULL,
  op                TEXT NOT NULL CHECK (op IN ('upsert', 'delete')),
  base_version      INTEGER NOT NULL,
  data_json         TEXT,
  client_updated_at TEXT NOT NULL,
  attempts          INTEGER NOT NULL DEFAULT 0,
  next_attempt_at   TEXT,
  last_error        TEXT,
  status            TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'syncing', 'failed', 'conflict')),
  created_at        TEXT NOT NULL
);
CREATE INDEX outbox_status_idx ON outbox (status, next_attempt_at);
CREATE INDEX outbox_entity_idx ON outbox (entity, entity_id);

-- Conflicts kept for manual resolution (both versions).
CREATE TABLE sync_conflicts (
  id               TEXT PRIMARY KEY,
  entity           TEXT NOT NULL,
  entity_id        TEXT NOT NULL,
  local_data_json  TEXT,
  server_data_json TEXT,
  server_version   INTEGER NOT NULL,
  created_at       TEXT NOT NULL
);

CREATE TABLE sync_state (
  key   TEXT PRIMARY KEY,                -- 'pull_cursor', 'last_push_at', 'last_pull_at'
  value TEXT NOT NULL
);

INSERT INTO schema_meta (key, value) VALUES ('schema_version', '1');
