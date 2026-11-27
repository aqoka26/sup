# База данных

## Облако: Cloudflare D1 (`migrations/d1`)

| Файл                       | Содержимое                                                                                                                                                                                                                                                                    |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0001_accounts.sql`        | users, auth_identities, sessions, auth_tokens, user_roles, profiles, user_preferences, user_consents, user_goals, goal_history, access_plans, entitlements                                                                                                                    |
| `0002_training.sql`        | muscle_groups, equipment, exercises (+ equipment/muscles/alternatives/media), user_exercises, favorite_exercises, workout_programs, program_days, program_exercises, workout_sessions, workout_session_exercises, workout_sets, personal_records, progression_recommendations |
| `0003_nutrition.sql`       | products, product_nutrition, product_barcodes, user_products, meal_types, food_entries, recipes, recipe_ingredients, favorite_products/recipes, meal_plans, meal_plan_items, shopping_lists, shopping_list_items, water_entries                                               |
| `0004_progress_health.sql` | body_measurements, body_measurement_values, body_photos, recovery_entries, sleep_entries, health_metrics, supplement_entries                                                                                                                                                  |
| `0005_ai.sql`              | ai_conversations, ai_messages, ai_memory, ai_jobs, ai_usage, ai_usage_limits, ai_prompt_versions, ai_model_configs, ai_proposed_actions                                                                                                                                       |
| `0006_system_sync.sql`     | media_files, notification_preferences, scheduled_notifications, push_tokens, achievements, user_achievements, feature_flags, app_configurations, audit_logs, sync_changes, sync_conflicts, idempotency_keys, rate_limits, support_feedback, account_deletion_requests         |
| `0007_reference_data.sql`  | Справочники: приёмы пищи, мышечные группы, оборудование, план доступа, конфигурация моделей ИИ и лимитов                                                                                                                                                                      |

### Соглашения

- Идентификаторы — UUID (TEXT). Для синхронизируемых сущностей UUID генерирует клиент.
- Время — ISO-8601 UTC (`TEXT`). Дневниковые записи дополнительно хранят `local_date` (дата в часовом поясе пользователя на момент события) — дневные сводки не «съезжают» при смене пояса.
- Синхронизируемые таблицы: `user_id`, `version`, `created_at`, `updated_at`, `deleted_at` (tombstone).
- `ON DELETE CASCADE` от `users` — удаление аккаунта удаляет все строки пользователя. Журнал аудита не каскадируется и не содержит персональных данных.
- CHECK-ограничения на допустимые значения и диапазоны; JSON-колонки проверяются `json_valid`.
- Пищевая ценность: `NULL` = нет данных (никогда не заменяется нулём). `food_entries` хранит **снимок** КБЖУ на момент добавления.
- Замеры не перезаписываются: каждый сеанс — новая строка `body_measurements` + значения в `body_measurement_values` (с `side` для парных частей тела и методом измерения % жира).
- Одна активная цель на пользователя — частичный уникальный индекс.
- `sync_changes.seq` — монотонный курсор pull-синхронизации; `(user_id, change_id)` уникален — идемпотентность push.
- Цены моделей ИИ в `ai_model_configs` = 0 до заполнения из актуального прайса Google (оценка расходов не выдумывается).

### Лимиты D1, учтённые в коде

- ≤ 100 параметров на запрос — выборки `IN (…)` разбиваются на части по 90.
- Атомарность связанных изменений — `db.batch([...])` (выполняется одной транзакцией).
- Размер БД ограничен тарифом D1; медиа хранятся в R2, в D1 — только метаданные.

## Устройство: SQLite (`migrations/sqlite`)

Локальная схема повторяет синхронизируемые сущности (без `user_id`: один файл БД на аккаунт) и добавляет:
`outbox`, `sync_conflicts`, `sync_state` (курсор), кэши каталогов (`exercise_cache`, `product_cache`) и
`workout_sessions.ui_state_json` для восстановления активной тренировки после закрытия приложения.

## Проверка

`pnpm migrations:check` применяет все миграции к чистым in-memory SQLite (`node:sqlite`) с включёнными
внешними ключами и выполняет `PRAGMA foreign_key_check` и `integrity_check`. Интеграционные тесты API
дополнительно применяют миграции к локальному D1 в Miniflare.
