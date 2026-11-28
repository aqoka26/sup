-- VOLT FIT AI — D1 schema, part 10: stage 5 (profile and analytics).
-- Recovery: sleep duration, steps, resting heart rate and data attribution (manual / Health Connect).
-- NULL means "unknown", never zero.
ALTER TABLE recovery_entries ADD COLUMN sleep_minutes INTEGER CHECK (sleep_minutes IS NULL OR sleep_minutes BETWEEN 0 AND 1440);
ALTER TABLE recovery_entries ADD COLUMN steps INTEGER CHECK (steps IS NULL OR steps BETWEEN 0 AND 200000);
ALTER TABLE recovery_entries ADD COLUMN resting_heart_rate INTEGER CHECK (resting_heart_rate IS NULL OR resting_heart_rate BETWEEN 25 AND 220);
ALTER TABLE recovery_entries ADD COLUMN data_sources_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(data_sources_json));

CREATE INDEX supplement_entries_user_updated_idx ON supplement_entries (user_id, updated_at);

-- Body photos synced to the cloud only with explicit opt-in: file in media storage, metadata here.
ALTER TABLE body_photos ADD COLUMN taken_at TEXT;
ALTER TABLE body_photos ADD COLUMN size_bytes INTEGER;
CREATE INDEX body_photos_user_updated_idx ON body_photos (user_id, updated_at);
