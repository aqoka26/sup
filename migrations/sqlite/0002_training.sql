-- VOLT FIT AI — local SQLite schema v2: training catalog cache and local settings.

-- Встроенные программы каталога (весь объект программы с днями и упражнениями).
CREATE TABLE program_cache (
  id          TEXT PRIMARY KEY,
  data_json   TEXT NOT NULL,
  sort_name   TEXT NOT NULL
);

-- Справочники каталога (группы мышц, оборудование) одним документом по ключу.
CREATE TABLE reference_cache (
  key         TEXT PRIMARY KEY,
  data_json   TEXT NOT NULL
);

-- Локальные настройки пользователя на этом устройстве (активная программа, следующий день и т. п.).
CREATE TABLE app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX workout_sets_completed_idx ON workout_sets (completed, completed_at);
CREATE INDEX wse_exercise_idx ON workout_session_exercises (exercise_id);

UPDATE schema_meta SET value = '2' WHERE key = 'schema_version';
