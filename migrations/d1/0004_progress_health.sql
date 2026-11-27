-- VOLT FIT AI — D1 schema, part 4: body measurements, photos, recovery, health data.

CREATE TABLE body_measurements (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  local_date  TEXT NOT NULL,
  measured_at TEXT NOT NULL,
  note        TEXT CHECK (note IS NULL OR length(note) <= 500),
  source      TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'health_connect', 'import')),
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX body_measurements_user_date_idx ON body_measurements (user_id, local_date);
CREATE INDEX body_measurements_user_updated_idx ON body_measurements (user_id, updated_at);

-- One row per metric of a measurement session. History is never overwritten: new session = new rows.
CREATE TABLE body_measurement_values (
  id              TEXT PRIMARY KEY,
  measurement_id  TEXT NOT NULL REFERENCES body_measurements (id) ON DELETE CASCADE,
  metric          TEXT NOT NULL CHECK (metric IN (
    'weight', 'body_fat_percent', 'chest', 'waist', 'hips', 'neck', 'shoulders',
    'biceps', 'forearm', 'quadriceps', 'calf')),
  side            TEXT NOT NULL DEFAULT 'none' CHECK (side IN ('none', 'left', 'right')),
  value           REAL NOT NULL CHECK (value > 0),
  unit            TEXT NOT NULL CHECK (unit IN ('kg', 'lb', 'cm', 'in', 'percent')),
  -- Body fat measurement method (only for body_fat_percent).
  method          TEXT CHECK (method IS NULL OR method IN ('bia_scale', 'calipers', 'dexa', 'navy_formula', 'visual_estimate', 'other')),
  UNIQUE (measurement_id, metric, side)
);

CREATE TABLE body_photos (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  -- Only present when the user opted into cloud photo sync.
  media_file_id TEXT,
  pose          TEXT NOT NULL CHECK (pose IN ('front', 'side', 'back')),
  local_date    TEXT NOT NULL,
  weight_kg     REAL,
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX body_photos_user_idx ON body_photos (user_id, local_date);

CREATE TABLE recovery_entries (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  local_date       TEXT NOT NULL,
  sleep_quality    INTEGER CHECK (sleep_quality IS NULL OR sleep_quality BETWEEN 1 AND 5),
  fatigue          INTEGER CHECK (fatigue IS NULL OR fatigue BETWEEN 1 AND 5),
  stress           INTEGER CHECK (stress IS NULL OR stress BETWEEN 1 AND 5),
  soreness         INTEGER CHECK (soreness IS NULL OR soreness BETWEEN 1 AND 5),
  readiness        INTEGER CHECK (readiness IS NULL OR readiness BETWEEN 1 AND 5),
  notes            TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE UNIQUE INDEX recovery_entries_user_date_uq ON recovery_entries (user_id, local_date) WHERE deleted_at IS NULL;
CREATE INDEX recovery_entries_user_updated_idx ON recovery_entries (user_id, updated_at);

CREATE TABLE sleep_entries (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  local_date  TEXT NOT NULL,             -- wake-up date
  start_at    TEXT NOT NULL,
  end_at      TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('manual', 'health_connect')),
  source_ref  TEXT,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (start_at < end_at)
);
CREATE UNIQUE INDEX sleep_entries_dedupe_uq ON sleep_entries (user_id, source, start_at, end_at);

CREATE TABLE health_metrics (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  metric      TEXT NOT NULL CHECK (metric IN ('steps', 'active_kcal', 'resting_heart_rate', 'heart_rate', 'distance_m', 'exercise_minutes')),
  value       REAL NOT NULL,
  start_at    TEXT NOT NULL,
  end_at      TEXT NOT NULL,
  local_date  TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('manual', 'health_connect')),
  -- Originating app package / record id for attribution and dedupe.
  data_origin TEXT,
  source_ref  TEXT,
  created_at  TEXT NOT NULL
);
CREATE UNIQUE INDEX health_metrics_dedupe_uq ON health_metrics (user_id, metric, source, start_at, end_at, coalesce(data_origin, ''));
CREATE INDEX health_metrics_user_date_idx ON health_metrics (user_id, metric, local_date);

CREATE TABLE supplement_entries (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  dosage      TEXT CHECK (dosage IS NULL OR length(dosage) <= 60),
  taken_at    TEXT NOT NULL,
  local_date  TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX supplement_entries_user_idx ON supplement_entries (user_id, local_date);
