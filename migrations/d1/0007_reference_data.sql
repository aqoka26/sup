-- VOLT FIT AI — reference data required by the schema (not test data).

INSERT INTO meal_types (id, user_id, code, name, sort_order, created_at) VALUES
  ('meal-breakfast', NULL, 'breakfast', 'Завтрак', 1, '2026-11-27T00:00:00.000Z'),
  ('meal-lunch',     NULL, 'lunch',     'Обед',    2, '2026-11-27T00:00:00.000Z'),
  ('meal-dinner',    NULL, 'dinner',    'Ужин',    3, '2026-11-27T00:00:00.000Z'),
  ('meal-snack',     NULL, 'snack',     'Перекус', 4, '2026-11-27T00:00:00.000Z');

INSERT INTO muscle_groups (id, parent_id, name_ru, name_en, body_view, sort_order) VALUES
  ('chest',      NULL, 'Грудь',        'Chest',      'front', 1),
  ('back',       NULL, 'Спина',        'Back',       'back',  2),
  ('lats',       'back', 'Широчайшие', 'Lats',       'back',  3),
  ('traps',      'back', 'Трапеции',   'Traps',      'back',  4),
  ('lower_back', 'back', 'Поясница',   'Lower back', 'back',  5),
  ('shoulders',  NULL, 'Плечи',        'Shoulders',  'both',  6),
  ('biceps',     NULL, 'Бицепс',       'Biceps',     'front', 7),
  ('triceps',    NULL, 'Трицепс',      'Triceps',    'back',  8),
  ('forearms',   NULL, 'Предплечья',   'Forearms',   'both',  9),
  ('abs',        NULL, 'Пресс',        'Abs',        'front', 10),
  ('obliques',   'abs', 'Косые мышцы', 'Obliques',   'front', 11),
  ('glutes',     NULL, 'Ягодицы',      'Glutes',     'back',  12),
  ('quadriceps', NULL, 'Квадрицепсы',  'Quadriceps', 'front', 13),
  ('hamstrings', NULL, 'Бицепс бедра', 'Hamstrings', 'back',  14),
  ('adductors',  NULL, 'Приводящие',   'Adductors',  'front', 15),
  ('calves',     NULL, 'Икры',         'Calves',     'back',  16);

INSERT INTO equipment (id, name_ru, name_en, category) VALUES
  ('barbell',         'Штанга',               'Barbell',          'free_weight'),
  ('dumbbell',        'Гантели',              'Dumbbells',        'free_weight'),
  ('kettlebell',      'Гиря',                 'Kettlebell',       'free_weight'),
  ('ez_bar',          'EZ-гриф',              'EZ bar',           'free_weight'),
  ('cable',           'Блочный тренажёр',     'Cable machine',    'machine'),
  ('machine',         'Тренажёр',             'Machine',          'machine'),
  ('smith_machine',   'Машина Смита',         'Smith machine',    'machine'),
  ('bench',           'Скамья',               'Bench',            'accessory'),
  ('pull_up_bar',     'Турник',               'Pull-up bar',      'bodyweight'),
  ('dip_bars',        'Брусья',               'Dip bars',         'bodyweight'),
  ('resistance_band', 'Эспандер-лента',       'Resistance band',  'accessory'),
  ('none',            'Без оборудования',     'No equipment',     'bodyweight'),
  ('treadmill',       'Беговая дорожка',      'Treadmill',        'cardio'),
  ('bike',            'Велотренажёр',         'Stationary bike',  'cardio'),
  ('rower',           'Гребной тренажёр',     'Rowing machine',   'cardio'),
  ('jump_rope',       'Скакалка',             'Jump rope',        'cardio');

INSERT INTO access_plans (id, code, title, limits_json, created_at) VALUES
  ('plan-free', 'free', 'Бесплатный', '{}', '2026-11-27T00:00:00.000Z');

INSERT INTO ai_model_configs (id, task, model_id, input_price_micros, output_price_micros, enabled, updated_by, updated_at) VALUES
  -- Model ids are configuration; override via admin panel or GEMINI_*_MODEL vars. Prices are placeholders = 0
  -- until set from the current Google pricing page (cost estimation then reports 0, not a guess).
  ('mc-chat',       'chat',       'gemini-flash-latest', 0, 0, 1, NULL, '2026-11-27T00:00:00.000Z'),
  ('mc-vision',     'vision',     'gemini-flash-latest', 0, 0, 1, NULL, '2026-11-27T00:00:00.000Z'),
  ('mc-video',      'video',      'gemini-flash-latest', 0, 0, 1, NULL, '2026-11-27T00:00:00.000Z'),
  ('mc-structured', 'structured', 'gemini-flash-latest', 0, 0, 1, NULL, '2026-11-27T00:00:00.000Z'),
  ('mc-complex',    'complex',    'gemini-pro-latest',   0, 0, 1, NULL, '2026-11-27T00:00:00.000Z');

INSERT INTO app_configurations (key, value_json, updated_by, updated_at) VALUES
  ('ai.kill_switch', 'false', NULL, '2026-11-27T00:00:00.000Z'),
  ('ai.default_limits', '{"dailyRequests":100,"dailyPhotoAnalyses":20,"dailyVideoAnalyses":3,"dailyBudgetMicros":200000,"monthlyBudgetMicros":3000000,"maxConcurrentJobs":2}', NULL, '2026-11-27T00:00:00.000Z'),
  ('ai.global_daily_budget_micros', '5000000', NULL, '2026-11-27T00:00:00.000Z');
