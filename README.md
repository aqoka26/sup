# SUP Fitness — спортивное приложение с ИИ-тренером

Android-приложение (Expo / React Native + TypeScript) с дневником питания, сканером штрих-кодов и кодов «Честный ЗНАК», базой упражнений с техникой, режимом активной тренировки, трекером антропометрии и ИИ-тренером на Google Gemini через собственный сервер.

```
sup/
├── mobile/     Expo SDK 58 приложение (expo-router, 5 вкладок)
├── server/     Node.js + Express прокси к Gemini (ключ хранится только здесь)
└── supabase/   SQL-миграции (PostgreSQL + RLS)
```

## Что внутри

| Вкладка | Возможности |
|---|---|
| **Главная** | SVG-кольцо калорий (Съедено / Осталось / Цель, тап переключает), прогресс-бары БЖУ, трекер воды `+250 / +500 мл`, тренировка дня по недельному сплиту, быстрые кнопки «Сканировать еду» и «Спросить ИИ-тренера» |
| **Тренировки** | Программы, база из 26 упражнений с фильтром по группам мышц и поиском. Карточка упражнения: демо техники (видео / Lottie / GIF или анимированная заглушка), 4 фазы техники, блок «Частые ошибки и защита от травм», целевые и вспомогательные мышцы. Активная тренировка: чек-лист подходов, вес и повторы (подставляются с прошлого раза), таймер отдыха с вибрацией, тоннаж, автоматические рекорды 1ПМ |
| **Питание** | Сканер EAN-13 / EAN-8 / UPC-A / UPC-E / QR / DataMatrix, Open Food Facts, распознавание фото еды через Gemini Vision, экран порции (слайдер + ввод, пересчёт КБЖУ, выбор приёма пищи), дневник по приёмам пищи, 10 ПП-рецептов с фильтрами и добавлением в 1 клик |
| **ИИ-Тренер** | Чат со стримингом ответов, Markdown, быстрые промпт-чипсы, история сохраняется локально. С каждым сообщением уходит срез профиля: биометрия, цель, норма и остаток КБЖУ, травмы, замеры, 1ПМ, последние тренировки |
| **Профиль** | Ассистент цели (Масса / Сушка / Рекомпозиция) с BMR по Миффлину–Сан Жеору и TDEE, мгновенный пересчёт макросов; вес, % жира, ИМТ; 7 объёмов; 1ПМ жим / присед / тяга; интерактивные графики за неделю / месяц / год; локальная галерея фото «До / После» |

Haptic Feedback срабатывает при переключении вкладок, отметке подхода, окончании отдыха, сканировании и сохранении.

### Сканер и «Честный ЗНАК»

Логика в [`mobile/src/lib/barcode.ts`](mobile/src/lib/barcode.ts), покрыта тестами:

- DataMatrix «Честный ЗНАК» `01 <GTIN-14> 21 <серийный> <GS> 91 … <GS> 92 …` → берётся GTIN после AI `01`, проверяется контрольная цифра GS1, GTIN-14 → EAN-13 (ведущий 0 отбрасывается; если индикатор не 0, EAN-13 собирается заново с новой контрольной цифрой). Поддерживаются префиксы `]d2`, ведущий FNC1 и форма `(01)…(21)…`.
- QR с GS1 Digital Link (`https://…/01/<GTIN>/…`) тоже превращается в EAN-13.
- UPC-A → EAN-13 (ведущий 0), UPC-E разворачивается в UPC-A.
- Если продукт не найден или это QR на блюдо / чек — приложение предлагает сфотографировать этикетку или тарелку, фото уменьшается до 1024 px и уходит на сервер в Gemini Vision, который возвращает `{name, portion_grams, calories, protein, fats, carbs, confidence}`.

### Хранение данных

- **Офлайн-first**: все записи (дневник, вода, тренировки, замеры, 1ПМ, фото) сначала пишутся в SQLite (`expo-sqlite`), приложение полностью работает без сети и без Supabase.
- **Supabase** (опционально): при наличии ключей приложение входит анонимно (`signInAnonymously`) и фоном синхронизирует несинхронизированные строки в Postgres. Все таблицы под RLS: пользователь видит только свои строки.
- Фото прогресса хранятся только на устройстве, в Supabase уходят лишь дата и вес.

## Быстрый старт

Нужны Node.js 20+ и аккаунт [Expo](https://expo.dev) для сборки `.apk`.

### 1. Сервер (Gemini-прокси)

```bash
cd server
cp .env.example .env          # впишите GEMINI_API_KEY
npm install
npm run dev                   # http://localhost:8080/health
```

Ключ: <https://aistudio.google.com/apikey>. Файл `.env` в git не попадает.

| Переменная | Обязательна | Описание |
|---|---|---|
| `GEMINI_API_KEY` | да | Ключ Google AI Studio |
| `GEMINI_MODEL` | нет | Модель чата, по умолчанию `gemini-flash-latest` |
| `GEMINI_VISION_MODEL` | нет | Модель распознавания фото, по умолчанию как `GEMINI_MODEL` |
| `PORT` | нет | Порт, по умолчанию `8080` |
| `REQUIRE_AUTH` | нет | `true` — принимать запросы к ИИ только с валидным JWT Supabase |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | при `REQUIRE_AUTH=true` | Для проверки токена |
| `CORS_ORIGIN` | нет | По умолчанию `*` |

Эндпоинты:

- `POST /api/chat` `{messages, context}` → Server-Sent Events `data: {"text": "…"}` … `data: [DONE]`. Системный промпт из ТЗ вшит в [`server/src/prompt.ts`](server/src/prompt.ts), плейсхолдеры `{{user_biometrics}}`, `{{consumed_today}}` и др. подставляются из `context` на каждый запрос.
- `POST /api/vision/food` `{imageBase64, mimeType, hint?, context?}` → JSON с КБЖУ (ответ модели ограничен JSON-схемой).
- `GET /api/products/:barcode` → нормализованный продукт из Open Food Facts на 100 г (с кэшем на 6 часов).
- `GET /health`.

Есть rate limit (20 запросов к ИИ в минуту на IP). Для продакшена есть `server/Dockerfile`, подходит для Render, Railway, Fly.io, Cloud Run:

```bash
docker build -t sup-server ./server
docker run -p 8080:8080 -e GEMINI_API_KEY=... sup-server
```

### 2. Supabase (опционально)

1. Создайте проект на <https://supabase.com>.
2. **Authentication → Sign In / Providers → Allow anonymous sign-ins** — включить.
3. Примените миграцию: SQL Editor → вставить [`supabase/migrations/20261127000000_init.sql`](supabase/migrations/20261127000000_init.sql) → Run. Или через CLI:
   ```bash
   npx supabase link --project-ref <ref>
   npx supabase db push
   ```
4. Возьмите `Project URL` и `anon public` ключ в **Project Settings → API**.

Таблицы: `profiles`, `body_measurements`, `strength_records`, `food_entries`, `water_logs`, `workout_sessions`, `progress_photos`, `products` (общий кэш продуктов).

### 3. Мобильное приложение

```bash
cd mobile
cp .env.example .env
npm install
```

`.env`:

```
EXPO_PUBLIC_API_URL=http://10.0.2.2:8080       # эмулятор; для телефона — IP компьютера или URL сервера
EXPO_PUBLIC_SUPABASE_URL=https://xxxx.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=eyJ...
```

`EXPO_PUBLIC_*` попадают в сборку, поэтому там только публичные значения. `GEMINI_API_KEY` в приложение не попадает никогда.

Запуск для разработки (камера, SQLite и вибрация требуют dev-сборку, а не Expo Go):

```bash
npx expo run:android          # нужен Android SDK
# или собрать dev-клиент в облаке:
npx eas-cli@latest build -p android --profile development
npx expo start --dev-client
```

## Сборка `.apk`

```bash
npm install -g eas-cli        # или используйте npx eas-cli@latest
cd mobile
eas login
eas init                      # создаст проект в Expo; ID можно передать через EAS_PROJECT_ID
```

Переменные для облачной сборки задайте в Expo (они не хранятся в репозитории):

```bash
eas env:create --environment preview --name EXPO_PUBLIC_API_URL --value https://your-server.example.com --visibility plaintext
eas env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value https://xxxx.supabase.co --visibility plaintext
eas env:create --environment preview --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value eyJ... --visibility plaintext
```

Сборка:

```bash
npm run build:apk             # = eas build -p android --profile preview  → ссылка на .apk
npm run build:aab             # = профиль production → .aab для Google Play
```

Профили в [`mobile/eas.json`](mobile/eas.json): `development` (dev-клиент, apk), `preview` (apk для установки), `production` (app-bundle).

Локальная сборка без облака: `eas build -p android --profile preview --local` (нужны Android SDK и JDK 17).

## Проверки

```bash
cd server && npm run typecheck && npm test     # промпт, парсинг Vision, Open Food Facts, SSE-стрим
cd mobile && npm run typecheck && npm test     # штрих-коды / Честный ЗНАК, BMR, КБЖУ, 1ПМ
```

## Как расширять

- **Видео техники**: в [`mobile/src/data/exercises.ts`](mobile/src/data/exercises.ts) добавьте упражнению `media: { type: 'video' | 'lottie' | 'gif', uri: '…' }`. Без `media` показывается анимированная заглушка.
- **Свой сплит**: `WEEKLY_SPLIT` и `PROGRAMS` в том же файле.
- **Рецепты**: [`mobile/src/data/recipes.ts`](mobile/src/data/recipes.ts).
- **Поведение ИИ**: текст `system_instruction` в [`server/src/prompt.ts`](server/src/prompt.ts).
