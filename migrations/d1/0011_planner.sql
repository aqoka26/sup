-- VOLT FIT AI — stage 6: planner (calendar events) and push delivery bookkeeping.

CREATE TABLE planned_events (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('workout', 'meal', 'measurement', 'sleep', 'recovery', 'custom')),
  title             TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  local_date        TEXT NOT NULL,
  local_time        TEXT CHECK (local_time IS NULL OR local_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  duration_min      INTEGER CHECK (duration_min IS NULL OR duration_min BETWEEN 1 AND 1440),
  remind_before_min INTEGER CHECK (remind_before_min IS NULL OR remind_before_min BETWEEN 0 AND 1440),
  program_day_id    TEXT,
  notes             TEXT CHECK (notes IS NULL OR length(notes) <= 1000),
  completed_at      TEXT,
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);
CREATE INDEX planned_events_user_date_idx ON planned_events (user_id, local_date);
CREATE INDEX planned_events_user_updated_idx ON planned_events (user_id, updated_at);

-- Push: device time zone and the last weekly report sent, so the hourly cron sends once per week.
ALTER TABLE push_tokens ADD COLUMN timezone TEXT;
ALTER TABLE push_tokens ADD COLUMN last_weekly_report_at TEXT;
