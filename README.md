# VOLT FIT AI

Android-приложение для тренировок, питания, восстановления и прогресса с персональным ИИ-тренером.
Мобильный клиент — Expo / React Native, бэкенд — Cloudflare Workers + D1 + KV (R2 по желанию), ИИ — Google Gemini
через серверный прокси. Админ-панель и публичный сайт — на Cloudflare Workers Assets.

> Что реально сделано и проверено, что требует внешних аккаунтов — в [docs/DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md).

## Структура

```
packages/
  types/          доменные типы (общие для клиента и сервера)
  calculations/   детерминированные расчёты: BMR/TDEE/БЖУ, порции, тоннаж, 1ПМ, блины,
                  прогрессия, GS1/GTIN, таймеры, часовые пояса, тренды, правила синхронизации
  validation/     Zod-схемы API и синхронизируемых сущностей
  design-tokens/  дизайн-система HYBRID (цвета, отступы, типографика) + проверка контраста
  prompts/        системные промпты Gemini (FITNESS_COACH, FOOD_VISION и др.)
apps/
  mobile/         Android-приложение (Expo SDK 58, Expo Router): 5 вкладок, офлайн-база SQLite, синхронизация
  admin/          админ-панель (React + Vite + Tailwind): роли, MFA, контент, ИИ, журнал действий
  website/        публичный сайт: возможности, поддержка, политика, условия, удаление аккаунта
workers/
  api/            Cloudflare Worker (Hono): /api/v1 — авторизация, синхронизация, каталоги, ИИ, медиа, админка
migrations/
  d1/             SQL-миграции облачной базы D1
  sqlite/         схема локальной базы мобильного приложения (expo-sqlite)
scripts/          генерация каталогов и миграций, проверка миграций
docs/             архитектура, БД, API, безопасность, тестирование, развёртывание, статус
```

## Быстрый старт

Требования: Node.js ≥ 22.12, pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm test               # unit-тесты, интеграционные тесты Worker на локальном D1 (Miniflare), сайт, панель
pnpm typecheck
pnpm lint
pnpm migrations:check   # применяет все миграции к чистой SQLite и проверяет внешние ключи
```

Локальный запуск:

```bash
# API
cd workers/api
cp .dev.vars.example .dev.vars          # впиши AUTH_SECRET (openssl rand -base64 48) и GEMINI_API_KEY
pnpm db:migrate:local                   # миграции в локальный D1
pnpm dev                                # http://localhost:8787/api/v1/health

# Приложение (Expo Dev Client или эмулятор)
cd apps/mobile && cp .env.example .env && pnpm start

# Админ-панель
cd apps/admin && pnpm dev               # http://localhost:5173
```

## Сборка Android

- **Без аккаунта Expo:** workflow «Android build» в GitHub Actions собирает release-APK (подписан отладочным ключом,
  для установки на телефон) при каждом изменении приложения в `main` или вручную; APK — в артефактах запуска.
- **Через EAS:** `npx eas-cli build -p android --profile preview` (APK) или `--profile production` (AAB).

Подробности, подпись AAB для Google Play и развёртывание в Cloudflare — [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Документация

- [Архитектура](docs/ARCHITECTURE.md)
- [База данных](docs/DATABASE.md)
- [API](docs/API.md)
- [Безопасность](docs/SECURITY.md)
- [Тестирование](docs/TESTING.md)
- [Развёртывание](docs/DEPLOYMENT.md)
- [Статус разработки](docs/DEVELOPMENT_STATUS.md)
