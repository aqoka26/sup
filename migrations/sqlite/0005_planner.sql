-- VOLT FIT AI — local SQLite, part 5: planner and engagement (stage 6).

CREATE TABLE planned_events (
  id                TEXT PRIMARY KEY,
  kind              TEXT NOT NULL,
  title             TEXT NOT NULL,
  local_date        TEXT NOT NULL,
  local_time        TEXT,
  duration_min      INTEGER,
  remind_before_min INTEGER,
  program_day_id    TEXT,
  notes             TEXT,
  completed_at      TEXT,
  version           INTEGER NOT NULL DEFAULT 0,
  sync_status       TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);
CREATE INDEX planned_events_date_idx ON planned_events (local_date);

-- Achievements already shown to the user (to send a positive notification only once).
CREATE TABLE achievement_log (
  achievement_id TEXT PRIMARY KEY,
  unlocked_at    TEXT NOT NULL
);

UPDATE schema_meta SET value = '5' WHERE key = 'schema_version';
