-- VOLT FIT AI — D1 schema, part 2: exercise catalog and training log.

CREATE TABLE muscle_groups (
  id         TEXT PRIMARY KEY,           -- stable slug, e.g. 'chest', 'lats'
  parent_id  TEXT REFERENCES muscle_groups (id),
  name_ru    TEXT NOT NULL,
  name_en    TEXT NOT NULL,
  body_view  TEXT NOT NULL CHECK (body_view IN ('front', 'back', 'both')),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE equipment (
  id       TEXT PRIMARY KEY,             -- slug, e.g. 'barbell'
  name_ru  TEXT NOT NULL,
  name_en  TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('free_weight', 'machine', 'bodyweight', 'cardio', 'accessory'))
);

CREATE TABLE exercises (
  id                 TEXT PRIMARY KEY,
  slug               TEXT NOT NULL UNIQUE,
  name_ru            TEXT NOT NULL,
  name_en            TEXT NOT NULL,
  description_ru     TEXT,
  description_en     TEXT,
  primary_muscle_id  TEXT NOT NULL REFERENCES muscle_groups (id),
  exercise_type      TEXT NOT NULL CHECK (exercise_type IN ('strength', 'cardio', 'mobility', 'stretching', 'plyometric', 'functional')),
  load_type          TEXT NOT NULL CHECK (load_type IN ('external', 'bodyweight', 'bodyweight_plus', 'assisted', 'machine')),
  -- Share of bodyweight moved, for tonnage of bodyweight exercises.
  bodyweight_factor  REAL CHECK (bodyweight_factor IS NULL OR bodyweight_factor BETWEEN 0 AND 1.5),
  difficulty         TEXT NOT NULL CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
  movement_pattern   TEXT CHECK (movement_pattern IN ('push', 'pull', 'squat', 'hinge', 'lunge', 'carry', 'rotation', 'isolation', 'locomotion', 'other')),
  body_position      TEXT CHECK (body_position IN ('standing', 'seated', 'lying', 'kneeling', 'hanging', 'other')),
  unilateral         INTEGER NOT NULL DEFAULT 0 CHECK (unilateral IN (0, 1)),
  locations_json     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(locations_json)),
  technique_json     TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(technique_json)),
  breathing_ru       TEXT,
  breathing_en       TEXT,
  common_mistakes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(common_mistakes_json)),
  precautions_json   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(precautions_json)),
  status             TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  version            INTEGER NOT NULL DEFAULT 1,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);
CREATE INDEX exercises_primary_muscle_idx ON exercises (primary_muscle_id, status);
CREATE INDEX exercises_updated_idx ON exercises (updated_at);

CREATE TABLE exercise_equipment (
  exercise_id  TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  equipment_id TEXT NOT NULL REFERENCES equipment (id),
  PRIMARY KEY (exercise_id, equipment_id)
);

CREATE TABLE exercise_muscles (
  exercise_id     TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  muscle_group_id TEXT NOT NULL REFERENCES muscle_groups (id),
  role            TEXT NOT NULL CHECK (role IN ('primary', 'secondary')),
  -- Contribution weight for the muscle load map (primary 1.0, secondary typically 0.5).
  load_factor     REAL NOT NULL DEFAULT 1 CHECK (load_factor BETWEEN 0 AND 1),
  PRIMARY KEY (exercise_id, muscle_group_id)
);
CREATE INDEX exercise_muscles_muscle_idx ON exercise_muscles (muscle_group_id);

CREATE TABLE exercise_alternatives (
  exercise_id     TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  alternative_id  TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  PRIMARY KEY (exercise_id, alternative_id),
  CHECK (exercise_id <> alternative_id)
);

CREATE TABLE exercise_media (
  id           TEXT PRIMARY KEY,
  exercise_id  TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  media_file_id TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('image', 'video', 'animation')),
  license      TEXT NOT NULL,            -- e.g. 'CC-BY-4.0', 'own'
  attribution  TEXT,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL
);
CREATE INDEX exercise_media_exercise_idx ON exercise_media (exercise_id, sort_order);

CREATE TABLE user_exercises (
  id                TEXT PRIMARY KEY,
  user_id           TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name              TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  primary_muscle_id TEXT REFERENCES muscle_groups (id),
  load_type         TEXT NOT NULL DEFAULT 'external' CHECK (load_type IN ('external', 'bodyweight', 'bodyweight_plus', 'assisted', 'machine')),
  unilateral        INTEGER NOT NULL DEFAULT 0 CHECK (unilateral IN (0, 1)),
  notes             TEXT,
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  deleted_at        TEXT
);
CREATE INDEX user_exercises_user_idx ON user_exercises (user_id, updated_at);

CREATE TABLE favorite_exercises (
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  exercise_id TEXT NOT NULL REFERENCES exercises (id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  PRIMARY KEY (user_id, exercise_id)
);

CREATE TABLE workout_programs (
  id            TEXT PRIMARY KEY,
  -- NULL user_id = built-in catalog program.
  user_id       TEXT REFERENCES users (id) ON DELETE CASCADE,
  name          TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description   TEXT,
  split_type    TEXT NOT NULL CHECK (split_type IN ('full_body', 'upper_lower', 'push_pull_legs', 'body_part', 'home', 'strength', 'cardio', 'functional', 'beginner', 'custom')),
  goal_type     TEXT CHECK (goal_type IN ('muscle_gain', 'fat_loss', 'recomposition', 'maintenance', 'strength', 'endurance', 'general_health')),
  duration_weeks INTEGER CHECK (duration_weeks IS NULL OR duration_weeks BETWEEN 1 AND 52),
  source        TEXT NOT NULL DEFAULT 'user' CHECK (source IN ('catalog', 'user', 'ai_generated')),
  is_active     INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT
);
CREATE INDEX workout_programs_user_idx ON workout_programs (user_id, updated_at);

CREATE TABLE program_days (
  id          TEXT PRIMARY KEY,
  program_id  TEXT NOT NULL REFERENCES workout_programs (id) ON DELETE CASCADE,
  day_index   INTEGER NOT NULL CHECK (day_index BETWEEN 0 AND 13),
  weekday     INTEGER CHECK (weekday IS NULL OR weekday BETWEEN 1 AND 7),
  name        TEXT NOT NULL,
  UNIQUE (program_id, day_index)
);

CREATE TABLE program_exercises (
  id               TEXT PRIMARY KEY,
  program_day_id   TEXT NOT NULL REFERENCES program_days (id) ON DELETE CASCADE,
  exercise_id      TEXT REFERENCES exercises (id),
  user_exercise_id TEXT REFERENCES user_exercises (id),
  sort_order       INTEGER NOT NULL,
  superset_group   INTEGER,
  warmup_sets      INTEGER NOT NULL DEFAULT 0 CHECK (warmup_sets BETWEEN 0 AND 10),
  working_sets     INTEGER NOT NULL CHECK (working_sets BETWEEN 1 AND 20),
  rep_min          INTEGER NOT NULL CHECK (rep_min BETWEEN 1 AND 100),
  rep_max          INTEGER NOT NULL CHECK (rep_max BETWEEN 1 AND 100),
  target_weight_kg REAL CHECK (target_weight_kg IS NULL OR target_weight_kg >= 0),
  target_rpe       REAL CHECK (target_rpe IS NULL OR target_rpe BETWEEN 1 AND 10),
  target_rir       INTEGER CHECK (target_rir IS NULL OR target_rir BETWEEN 0 AND 10),
  rest_sec         INTEGER CHECK (rest_sec IS NULL OR rest_sec BETWEEN 0 AND 1800),
  tempo            TEXT CHECK (tempo IS NULL OR length(tempo) <= 16),
  notes            TEXT,
  CHECK (rep_min <= rep_max),
  CHECK ((exercise_id IS NULL) <> (user_exercise_id IS NULL))
);
CREATE INDEX program_exercises_day_idx ON program_exercises (program_day_id, sort_order);

CREATE TABLE workout_sessions (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  program_day_id  TEXT REFERENCES program_days (id) ON DELETE SET NULL,
  name            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('active', 'completed', 'abandoned')),
  local_date      TEXT NOT NULL,
  started_at      TEXT NOT NULL,
  finished_at     TEXT,
  paused_total_ms INTEGER NOT NULL DEFAULT 0 CHECK (paused_total_ms >= 0),
  perceived_difficulty INTEGER CHECK (perceived_difficulty IS NULL OR perceived_difficulty BETWEEN 1 AND 10),
  bodyweight_kg   REAL,
  notes           TEXT,
  version         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX workout_sessions_user_date_idx ON workout_sessions (user_id, local_date);
CREATE INDEX workout_sessions_user_updated_idx ON workout_sessions (user_id, updated_at);

CREATE TABLE workout_session_exercises (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  session_id       TEXT NOT NULL REFERENCES workout_sessions (id) ON DELETE CASCADE,
  exercise_id      TEXT REFERENCES exercises (id),
  user_exercise_id TEXT REFERENCES user_exercises (id),
  sort_order       INTEGER NOT NULL,
  superset_group   INTEGER,
  rep_min          INTEGER,
  rep_max          INTEGER,
  rest_sec         INTEGER,
  notes            TEXT,
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT,
  CHECK ((exercise_id IS NULL) <> (user_exercise_id IS NULL))
);
CREATE INDEX wse_session_idx ON workout_session_exercises (session_id, sort_order);
CREATE INDEX wse_user_exercise_idx ON workout_session_exercises (user_id, exercise_id);

CREATE TABLE workout_sets (
  id                  TEXT PRIMARY KEY,
  user_id             TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  session_exercise_id TEXT NOT NULL REFERENCES workout_session_exercises (id) ON DELETE CASCADE,
  set_index           INTEGER NOT NULL CHECK (set_index >= 0),
  set_type            TEXT NOT NULL CHECK (set_type IN ('warmup', 'working', 'dropset', 'failure')),
  load_type           TEXT NOT NULL CHECK (load_type IN ('external', 'bodyweight', 'bodyweight_plus', 'assisted', 'machine')),
  weight_kg           REAL CHECK (weight_kg IS NULL OR weight_kg BETWEEN 0 AND 1000),
  reps                INTEGER CHECK (reps IS NULL OR reps BETWEEN 0 AND 1000),
  duration_sec        INTEGER CHECK (duration_sec IS NULL OR duration_sec >= 0),
  distance_m          REAL CHECK (distance_m IS NULL OR distance_m >= 0),
  rpe                 REAL CHECK (rpe IS NULL OR rpe BETWEEN 1 AND 10),
  rir                 INTEGER CHECK (rir IS NULL OR rir BETWEEN 0 AND 10),
  unilateral          INTEGER NOT NULL DEFAULT 0 CHECK (unilateral IN (0, 1)),
  completed           INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
  completed_at        TEXT,
  version             INTEGER NOT NULL DEFAULT 1,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  deleted_at          TEXT
);
CREATE INDEX workout_sets_exercise_idx ON workout_sets (session_exercise_id, set_index);
CREATE INDEX workout_sets_user_updated_idx ON workout_sets (user_id, updated_at);

CREATE TABLE personal_records (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  exercise_id      TEXT REFERENCES exercises (id),
  user_exercise_id TEXT REFERENCES user_exercises (id),
  record_type      TEXT NOT NULL CHECK (record_type IN ('max_weight', 'actual_1rm', 'estimated_1rm', 'max_reps', 'max_volume_set', 'max_session_volume')),
  value            REAL NOT NULL,
  reps             INTEGER,
  workout_set_id   TEXT REFERENCES workout_sets (id) ON DELETE SET NULL,
  achieved_at      TEXT NOT NULL,
  created_at       TEXT NOT NULL,
  CHECK ((exercise_id IS NULL) <> (user_exercise_id IS NULL))
);
CREATE INDEX personal_records_user_exercise_idx ON personal_records (user_id, exercise_id, record_type);

CREATE TABLE progression_recommendations (
  id               TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  exercise_id      TEXT REFERENCES exercises (id),
  user_exercise_id TEXT REFERENCES user_exercises (id),
  action           TEXT NOT NULL CHECK (action IN ('increase_weight', 'keep', 'increase_reps', 'decrease_weight', 'consider_deload')),
  reason           TEXT NOT NULL,
  suggested_weight_kg REAL,
  suggested_reps   INTEGER,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'dismissed')),
  created_at       TEXT NOT NULL,
  decided_at       TEXT
);
CREATE INDEX progression_user_idx ON progression_recommendations (user_id, status);
