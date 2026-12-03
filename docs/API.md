# API v1

База: `https://<worker>/api/v1`. Формат — JSON. Авторизация — `Authorization: Bearer <accessToken>`.

## Ошибки

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Некорректные данные запроса",
    "request_id": "…",
    "retryable": false,
    "details": []
  }
}
```

`request_id` совпадает с заголовком `X-Request-Id`. Stack trace клиенту не передаётся.

| Код                                                | HTTP | Когда                                                      |
| -------------------------------------------------- | ---- | ---------------------------------------------------------- |
| VALIDATION_ERROR                                   | 400  | тело/параметры не прошли Zod                               |
| UNAUTHORIZED / TOKEN_EXPIRED / INVALID_CREDENTIALS | 401  | нет/неверный/просроченный токен, неверный пароль           |
| FORBIDDEN / ACCOUNT_BLOCKED                        | 403  | нет прав, аккаунт заблокирован                             |
| NOT_FOUND                                          | 404  | ресурса нет **или он чужой** (не раскрываем существование) |
| CONFLICT / EMAIL_TAKEN                             | 409  |                                                            |
| PAYLOAD_TOO_LARGE                                  | 413  | JSON > 512 КБ                                              |
| RATE_LIMITED                                       | 429  | с заголовком `Retry-After`, `retryable: true`              |
| GOOGLE_NOT_CONFIGURED                              | 503  | не задан `GOOGLE_CLIENT_IDS`                               |
| AI_UNAVAILABLE                                     | 503  | ИИ не настроен, Google не отвечает или ответ некорректен   |
| AI_LIMIT_REACHED                                   | 429  | исчерпан дневной лимит запросов, фото или бюджета          |
| AI_BLOCKED                                         | 422  | ответ заблокирован фильтром безопасности модели            |
| AI_CONSENT_REQUIRED                                | 403  | нет согласия на обработку данных ИИ (или на память)        |

## Реализовано (этап 1)

| Метод и путь                               | Авторизация            | Лимит        | Описание                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------ | ---------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                              | —                      | —            | Проверка доступности                                                                                                                                                                                                                                                                                                                     |
| `POST /auth/guest`                         | —                      | 5/час/IP     | Гостевой аккаунт → токены (201)                                                                                                                                                                                                                                                                                                          |
| `POST /auth/google`                        | — (или гостевой токен) | 30/мин/IP    | `{ idToken, nonce?, deviceName?, platform? }`. С гостевым токеном — превращает гостя в аккаунт                                                                                                                                                                                                                                           |
| `POST /auth/email/register`                | — (или гостевой токен) | 5/час/IP     | `{ email, password (≥10), displayName? }`                                                                                                                                                                                                                                                                                                |
| `POST /auth/email/login`                   | —                      | 10/15 мин/IP | `{ email, password }`                                                                                                                                                                                                                                                                                                                    |
| `POST /auth/refresh`                       | —                      | 30/мин/IP    | `{ refreshToken }` → новая пара, старый refresh отзывается                                                                                                                                                                                                                                                                               |
| `POST /auth/logout`                        | user                   |              | Отзывает текущую сессию (204)                                                                                                                                                                                                                                                                                                            |
| `GET /auth/sessions`                       | user                   |              | Активные сессии (устройства)                                                                                                                                                                                                                                                                                                             |
| `DELETE /auth/sessions/:id`                | user                   |              | Отзыв своей сессии                                                                                                                                                                                                                                                                                                                       |
| `POST /auth/sessions/revoke-others`        | user                   |              | Выход на других устройствах                                                                                                                                                                                                                                                                                                              |
| `GET /users/me`                            | user                   |              | Пользователь, роли, профиль, активная цель                                                                                                                                                                                                                                                                                               |
| `POST /sync/push`                          | user                   | 120/мин/user | До 100 изменений из outbox                                                                                                                                                                                                                                                                                                               |
| `GET /sync/pull?cursor=&limit=`            | user                   | 240/мин/user | Изменения после курсора (≤ 500)                                                                                                                                                                                                                                                                                                          |
| `GET /sync/status`                         | user                   |              | Последний курсор, число открытых конфликтов                                                                                                                                                                                                                                                                                              |
| `POST /account/delete`                     | user                   | 3/час/user   | `{ "confirm": "DELETE" }` — удаляет файлы R2 и все строки пользователя                                                                                                                                                                                                                                                                   |
| `GET /catalog/training`                    | user                   | 60/час/user  | Каталог упражнений (≥ 100), программы, мышцы, инвентарь. `ETag` = версия каталога, `If-None-Match` → 304, кэш KV 1 ч (этап 2)                                                                                                                                                                                                            |
| `GET /catalog/nutrition`                   | user                   | 60/час/user  | Базовые продукты (≥ 100, на 100 г, справочные значения), рецепты (≥ 50) с ингредиентами, приёмы пищи. `ETag`/304, кэш KV 1 ч (этап 3)                                                                                                                                                                                                    |
| `GET /products/barcode/:code?format=upc_e` | user                   | 60/мин/user  | EAN-13/EAN-8/UPC-A/UPC-E/GTIN-14 → `{ product, stale }`. Цепочка: D1 → Open Food Facts (API v2, только нужные поля), найденное сохраняется в D1 на 30 дней, «не найдено» — в KV на сутки. Ошибки: `INVALID_BARCODE` 400, `PRODUCT_NOT_FOUND` 404, `UPSTREAM_UNAVAILABLE` 503 (retryable; при наличии копии отдаётся она с `stale: true`) |
| `GET /products/search?q=&limit=`           | user                   | 120/мин/user | Поиск по названию/бренду среди каталога и сохранённых товаров OFF (без учёта регистра, ё = е); если найдено меньше 5 и запрос ≥ 3 символов — дополняется поиском Open Food Facts (кэш 7 дней, не чаще 8 раз в минуту на весь API)                                                                                                        |
| `GET /products/:id`                        | user                   |              | Один продукт                                                                                                                                                                                                                                                                                                                             |

Ответ токенов:

```json
{
  "accessToken": "…",
  "accessTokenExpiresIn": 900,
  "refreshToken": "…",
  "refreshTokenExpiresAt": "…",
  "user": { "id": "…", "roles": ["user"], "isGuest": false, "email": "…", "emailVerified": false }
}
```

### Синхронизация

`POST /sync/push`

```json
{
  "changes": [
    {
      "changeId": "uuid",
      "entity": "water_entries",
      "entityId": "uuid",
      "op": "upsert",
      "baseVersion": 0,
      "data": { "localDate": "2026-11-27", "amountMl": 250, "consumedAt": "…" },
      "clientUpdatedAt": "…"
    }
  ]
}
```

Результат для каждого изменения: `applied` (+`version`), `duplicate`, `rejected` (+`errorCode`:
`VALIDATION_ERROR`, `NOT_FOUND`, `NOT_DELETABLE`, `NOT_CREATABLE`, `REFERENCE_NOT_FOUND:<field>`,
`CONSTRAINT_VIOLATION`), `conflict` (+`resolution`: `server_wins` | `manual` | `retry`, +`serverRecord`).

Сущности и схемы данных — `packages/validation` (`syncEntityDataSchemas`): `profiles`, `user_goals`,
`water_entries`, `body_measurements`, `user_products`, `food_entries`, `workout_sessions`, `workout_session_exercises`,
`workout_sets`, `recovery_entries`, `supplement_entries`, `planned_events`.

## Фото прогресса (этап 5)

Облачная копия фото — только после явного включения пользователем в приложении. Файлы приватные (только владелец),
хранятся в R2 или KV (`media_files`, purpose `body_photo`) и удаляются вместе с аккаунтом.

| Метод    | Путь                          | Описание                                                                                                                           |
| -------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/media/body-photos`          | Список облачных фото: `{ photos: [{ id, pose, localDate, takenAt, weightKg, sizeBytes, updatedAt }] }`                             |
| `PUT`    | `/media/body-photos/:id`      | Загрузка JPEG (`Content-Type: image/jpeg`, ≤ 6 МБ, проверка сигнатуры); query: `pose`, `localDate`, `takenAt`, `weightKg?`. 60/час |
| `GET`    | `/media/body-photos/:id/file` | Файл фото (`Cache-Control: private, no-store`)                                                                                     |
| `DELETE` | `/media/body-photos/:id`      | Удалить фото из облака (204)                                                                                                       |
| `DELETE` | `/media/body-photos`          | Удалить все облачные фото: `{ deleted }`                                                                                           |

Синхронизируемые сущности этапа 5: `recovery_entries` дополнена полями `sleepMinutes`, `steps`, `restingHeartRate`,
`dataSources` (null — неизвестно); новая сущность `supplement_entries` (`name`, `dosage`, `takenAt`, `localDate`).

## Календарь и уведомления (этап 6)

Синхронизируемая сущность `planned_events`: `kind` (`workout` | `meal` | `measurement` | `sleep` | `recovery` |
`custom`), `title`, `localDate`, `localTime` (`ЧЧ:ММ` или null — на весь день), `durationMin`, `remindBeforeMin`
(null — без напоминания), `programDayId`, `notes`, `completedAt`.

Напоминания планируются на устройстве (локальные уведомления). Сервер отправляет только push итогов недели через
Expo Push Service: cron раз в час проверяет день и час недели в часовом поясе устройства, тихие часы и не отправляет
повторно в течение 6 дней. Тексты нейтральные, без данных о здоровье.

| Метод    | Путь                        | Описание                                                                                                                                                                 |
| -------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `PUT`    | `/notifications/push-token` | `{ token: "ExponentPushToken[…]", platform, timezone, enabled: { [категория]: bool }, quietHours: { start, end } \| null, weeklyReport: { weekday 1–7, time } }`. 30/час |
| `DELETE` | `/notifications/push-token` | `{ token }` — отключить push на устройстве (204)                                                                                                                         |

## ИИ-тренер (этап 4)

Все маршруты требуют входа; кроме `/ai/status` — зарегистрированный аккаунт (не гость). Ключ Gemini хранится только в
секрете Worker. Модель: `GEMINI_MODEL_CHAT` / `GEMINI_MODEL_VISION`, иначе таблица `ai_model_configs`, иначе
`gemini-flash-latest`; при перегрузке (429/503 после двух повторов) — `gemini-flash-lite-latest`. Каждый запрос к модели
резервирует место в дневном лимите (`ai_usage`) одним атомарным запросом; ошибка до ответа модели лимит не тратит.

| Метод    | Путь                                | Описание                                                                                                    |
| -------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `GET`    | `/ai/status`                        | `{ available, reason, model, consents, usage: { used, limit }, quickPrompts }`                              |
| `POST`   | `/ai/consents`                      | `{ type: ai_processing \| ai_memory \| health_data_ai, granted }` — запись в журнал согласий                |
| `GET`    | `/ai/conversations`                 | список диалогов                                                                                             |
| `POST`   | `/ai/conversations`                 | `{ title? }` → диалог (201)                                                                                 |
| `PATCH`  | `/ai/conversations/:id`             | `{ title }`                                                                                                 |
| `DELETE` | `/ai/conversations[/:id]`           | полное удаление (сообщения удаляются каскадом)                                                              |
| `GET`    | `/ai/conversations/:id/messages`    | сообщения с предложениями и их статусами                                                                    |
| `POST`   | `/ai/conversations/:id/messages`    | `{ text ≤ 4000 }` → `text/event-stream`: `meta`, `delta`, `tool`, `proposal`, `done` \| `error`. 20/мин     |
| `POST`   | `/ai/conversations/:id/regenerate`  | заново ответить на последнее сообщение (поток, как выше)                                                    |
| `GET`    | `/ai/proposals?status=`             | предложения ИИ                                                                                              |
| `POST`   | `/ai/proposals/:id/decision`        | `{ decision: accepted \| rejected, resultRef? }`; память применяется сервером, питание и цель — приложением |
| `GET`    | `/ai/memory`                        | факты персональной памяти                                                                                   |
| `POST`   | `/ai/memory`                        | `{ category, content ≤ 500 }`                                                                               |
| `PATCH`  | `/ai/memory/:id`                    | `{ content }`                                                                                               |
| `DELETE` | `/ai/memory[/:id]`                  | физическое удаление                                                                                         |
| `POST`   | `/ai/vision/food?mode=plate\|label` | тело — JPEG/PNG/WebP ≤ 4 МБ; ответ `{ items: FoodVisionItem[], unrecognized_reason }`. Фото не сохраняется  |

### Генераторы, голос, видео, холодильник, прогресс (этап 4, часть 2)

Ответы модели проходят Structured Output и проверку Zod; суммы, отклонения и ограничения считает сервер. Ничего из
этого не записывается в дневник само: запись — только после подтверждения в приложении.

| Метод    | Путь                  | Описание                                                                                                                                                           |
| -------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`   | `/ai/plans/workout`   | `{ daysPerWeek?, sessionMin?, goalType?, wishes? }` → `{ draft, dropped, exerciseNames }`; упражнения только из каталога и доступного оборудования                 |
| `POST`   | `/ai/programs`        | `{ draft }` → программа пользователя (201), `GET /ai/programs` — список, `DELETE /ai/programs/:id`                                                                 |
| `POST`   | `/ai/plans/meal`      | `{ days 1–7, mealsPerDay?, wishes? }` → меню, суммы по дням, отклонение от нормы, список покупок; меню с аллергенами отклоняется                                   |
| `POST`   | `/ai/voice`           | тело — запись AAC/M4A/MP3/OGG/WAV ≤ 1 МБ, заголовок `X-Voice-Screen` (JSON, URL-кодирован) → `VoiceCommand`; команды записи всегда `needsConfirmation`             |
| `POST`   | `/ai/video/analyze`   | тело — MP4/MOV/WebM/3GP ≤ 30 МБ, `?exerciseId=&note=` → задача (202). Видео уходит во временное хранилище Gemini и удаляется после анализа; 5/час                  |
| `GET`    | `/ai/jobs/:id`        | статус задачи (`queued` → `running` → `succeeded` \| `failed` \| `cancelled`, `stage`); опрос продвигает задачу, анализ выполняется один раз                       |
| `GET`    | `/ai/jobs`            | последние 20 задач с результатами                                                                                                                                  |
| `DELETE` | `/ai/jobs/:id`        | отмена задачи в очереди или в работе: видео удаляется, лимит возвращается                                                                                          |
| `POST`   | `/ai/fridge/photo`    | тело — JPEG/PNG/WebP ≤ 4 МБ → `{ products (уверенность, needsConfirmation), recipes, remaining, warnings }`; рецепты с аллергенами убираются                       |
| `POST`   | `/ai/fridge/list`     | `{ products[1–40], wishes? }` — подтверждённый список → рецепты только из него                                                                                     |
| `POST`   | `/ai/progress/report` | `{ periodDays: 7 \| 30 \| 90 }` → `{ data (агрегаты сервера), report, suggestedCalories }`; достаточность данных не выше посчитанной сервером, норма ±15% максимум |

Результат анализа техники (`TechniqueResult`): упражнение, совпадение с выбранным, качество видео, наблюдения, возможные
ошибки с моментом на видео, рекомендации, ограничения, уверенность. Если качество плохое или уверенность
`insufficient`, наблюдения и ошибки отбрасываются и возвращается `reshootNeeded` с советами по съёмке.

Инструменты модели: `get_daily_nutrition`, `get_workout_history`, `get_body_measurements`, `get_recovery_summary`
(только с согласием `health_data_ai`), `search_exercises`, `search_products`, `search_recipes`, `calculate_macros`,
`calculate_training_volume`, `get_calendar` (события календаря и выполненные тренировки, до 62 дней), `propose_food_entry`,
`propose_goal_update`, `propose_calendar_event` (добавить, перенести или удалить событие — после подтверждения
пользователем), `propose_memory_entry` (только с согласием `ai_memory`). Инструменты читают данные только текущего пользователя; `propose_*` ничего не меняют.

## Админ-панель (этап 7)

Все маршруты `/admin/*` требуют access-токен сотрудника (роль `moderator`, `admin` или `owner`) и, кроме
`/admin/me` и `/admin/mfa/*`, подтверждённую двухфакторную проверку текущей сессии (TOTP, действует 12 ч и
сохраняется при обновлении токена). Без роли — `403 FORBIDDEN`, без проверки — `403 MFA_REQUIRED`, неверный
код — `401 MFA_INVALID`. Каждое изменение пишется в `audit_logs` (кто, что, над чем, request id).

| Маршрут                                                                                                                                                                                                            | Роль              | Назначение                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- | --------------------------------------------------------------------------------------------------------------------- |
| `GET /admin/me`                                                                                                                                                                                                    | любой сотрудник   | профиль, уровень, `mfaEnabled`, `mfaVerified`                                                                         |
| `POST /admin/mfa/setup` → `{secret, otpauthUri}`; `POST /admin/mfa/enable`, `POST /admin/mfa/verify` `{code}`                                                                                                      | любой             | включение и проверка TOTP; код нельзя использовать повторно                                                           |
| `GET /admin/dashboard`, `GET /admin/health`, `GET /admin/errors`                                                                                                                                                   | moderator         | сводка, состояние D1/KV/ИИ/cron, ошибки сервера (30 дней)                                                             |
| `GET /admin/flags`; `PUT/DELETE /admin/flags/:key`                                                                                                                                                                 | moderator / admin | флаги функций                                                                                                         |
| `GET /admin/feedback?status&kind`; `PATCH /admin/feedback/:id` `{status}`                                                                                                                                          | moderator         | обращения                                                                                                             |
| `GET /admin/audit?limit&before&actorId`                                                                                                                                                                            | admin             | журнал действий                                                                                                       |
| `GET /admin/content/reference`; `GET/POST /admin/content/exercises`; `GET/PUT /admin/content/exercises/:id` (с `version`, иначе `409 VERSION_CONFLICT`); `POST …/:id/status`; `POST/DELETE …/:id/media[/:mediaId]` | moderator         | каталог упражнений: черновик → публикация (нужны шаги техники), архив; медиа только с лицензией                       |
| `GET /admin/content/products?q&source&moderation`; `PATCH /admin/content/products/:id`                                                                                                                             | moderator         | продукты каталога с проверкой согласованности БЖУ и калорий; неизвестное — `null`                                     |
| `GET /admin/content/recipes`; `POST /admin/content/recipes/:id/status`                                                                                                                                             | moderator         | рецепты каталога                                                                                                      |
| `GET /admin/users?q&status&role&limit&offset`; `GET /admin/users/:id`                                                                                                                                              | admin             | учётные данные, роли, счётчики записей, лимиты, сессии — без содержимого дневников, фото и переписки                  |
| `PATCH /admin/users/:id/status` `{status}`; `POST …/sessions/revoke`; `PUT …/limits` `{limits \| null}`                                                                                                            | admin             | блокировка (отзывает сессии), лимиты ИИ                                                                               |
| `POST /admin/users/:id/delete` `{confirmEmail}`                                                                                                                                                                    | admin             | окончательное удаление; не для сотрудников                                                                            |
| `PUT /admin/users/:id/roles` `{roles}`                                                                                                                                                                             | owner             | роли `user` / `moderator` / `admin`                                                                                   |
| `GET /admin/ai/settings`; `PUT /admin/ai/models/:task`; `PUT /admin/ai/limits`; `PUT /admin/ai/kill-switch`; `PUT /admin/ai/global-budget`; `GET /admin/ai/usage?days`                                             | admin             | модели и цены (микродоллары за 1 млн токенов), лимиты по умолчанию, аварийное отключение, расход                      |
| `GET /admin/ai/prompts[/:key]`; `POST /admin/ai/prompts/:key` `{content}`; `POST …/:key/activate` `{version \| null}`; `POST …/:key/test` `{content?, input}`                                                      | admin             | версии системных промптов: новая версия неактивна, проверка без данных пользователей, включение и откат к встроенному |

## Публичные маршруты (этап 7)

- `POST /public/support` `{kind: bug|feature|content|account_deletion|other, message, contactEmail?}` — обращение
  в поддержку и запрос удаления без входа. Без токена нужен `contactEmail`; с токеном обращение привязывается к
  пользователю. 5 запросов в час с IP, скрытое поле `website` отсекает ботов (ответ 202 без записи).
- Вход и регистрация принимают `acceptedTerms` (версия документов, например `1.0`): сервер один раз записывает
  согласия `terms` и `privacy_policy` с этой версией.

## Запланировано

Маршруты из спецификации (`/exercises`, `/workout-programs`, `/products/*`, `/nutrition/*`, `/recipes`,
`/meal-plans`, `/media/*`, `/ai/*`, `/export`, `/import` и др.) добавляются по этапам —
см. [DEVELOPMENT_STATUS.md](DEVELOPMENT_STATUS.md). OpenAPI-документ будет генерироваться из Zod-схем.
