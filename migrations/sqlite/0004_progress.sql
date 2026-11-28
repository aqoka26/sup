-- VOLT FIT AI — local SQLite, part 4: profile and analytics (stage 5).

ALTER TABLE recovery_entries ADD COLUMN sleep_minutes INTEGER;
ALTER TABLE recovery_entries ADD COLUMN steps INTEGER;
ALTER TABLE recovery_entries ADD COLUMN resting_heart_rate INTEGER;
ALTER TABLE recovery_entries ADD COLUMN data_sources_json TEXT NOT NULL DEFAULT '[]';

CREATE TABLE supplement_entries (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  dosage      TEXT,
  taken_at    TEXT NOT NULL,
  local_date  TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 0,
  sync_status TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX supplement_entries_date_idx ON supplement_entries (local_date);

-- Progress photos are stored on the device by default (file in the app's private directory).
-- cloud_status: 'local' — never uploaded; 'pending' — queued for upload after opt-in;
-- 'synced' — uploaded; 'remote' — exists in the cloud, file not downloaded to this device yet.
CREATE TABLE body_photos (
  id           TEXT PRIMARY KEY,
  pose         TEXT NOT NULL CHECK (pose IN ('front', 'side', 'back')),
  local_date   TEXT NOT NULL,
  taken_at     TEXT NOT NULL,
  weight_kg    REAL,
  file_uri     TEXT,
  size_bytes   INTEGER,
  cloud_status TEXT NOT NULL DEFAULT 'local' CHECK (cloud_status IN ('local', 'pending', 'synced', 'remote')),
  created_at   TEXT NOT NULL
);
CREATE INDEX body_photos_date_idx ON body_photos (local_date, pose);

-- Health Connect import log: dedupe of already imported records by their Health Connect id.
CREATE TABLE health_import_log (
  record_type TEXT NOT NULL,
  record_id   TEXT NOT NULL,
  imported_at TEXT NOT NULL,
  PRIMARY KEY (record_type, record_id)
);

UPDATE schema_meta SET value = '4' WHERE key = 'schema_version';
