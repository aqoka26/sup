# VOLT FIT AI

Android-приложение для тренировок, питания, восстановления и прогресса с персональным ИИ-тренером.
Мобильный клиент — Expo / React Native, бэкенд — Cloudflare Workers + D1 + R2 + KV, ИИ — Google Gemini через серверный прокси.

> Статус: идёт этап 1 «Фундамент». Что реально сделано и проверено — в [docs/DEVELOPMENT_STATUS.md](docs/DEVELOPMENT_STATUS.md).

## Структура

```
packages/
  types/          доменные типы (общие для клиента и сервера)
  calculations/   детерминированные расчёты: BMR/TDEE/БЖУ, порции, тоннаж, 1ПМ, блины,
                  прогрессия, GS1/GTIN, таймеры, часовые пояса, тренды, правила синхронизации
  validation/     Zod-схемы API и синхронизируемых сущностей
  design-tokens/  дизайн-система HYBRID (цвета, отступы, типографика) + проверка контраста
apps/
  mobile/         Android-приложение (Expo SDK 58, Expo Router): онбординг, главная, офлайн-база и синхронизация
workers/
  api/            Cloudflare Worker (Hono): /api/v1 — авторизация, сессии, синхронизация, удаление аккаунта
migrations/
  d1/             SQL-миграции облачной базы D1 (75 таблиц)
  sqlite/         схема локальной базы мобильного приложения (expo-sqlite)
scripts/          служебные скрипты (проверка миграций)
docs/             архитектура, БД, API, безопасность, развёртывание, статус
```

Админ-панель (`apps/admin`), сайт (`apps/website`),
ИИ-воркер (`workers/ai`) и фоновые задачи (`workers/jobs`) добавляются на следующих этапах.

## Быстрый старт

Требования: Node.js ≥ 22.12, pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm test               # unit-тесты пакетов + интеграционные тесты Worker на локальном D1 (Miniflare)
pnpm typecheck
pnpm lint
pnpm migrations:check   # применяет все миграции к чистой SQLite и проверяет внешние ключи
```

Локальный запуск API:

```bash
cd workers/api
cp .dev.vars.example .dev.vars          # впиши AUTH_SECRET (openssl rand -base64 48)
pnpm db:migrate:local                   # миграции в локальный D1
pnpm dev                                # http://localhost:8787/api/v1/health
```

Развёртывание в Cloudflare — [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Документация

- [Архитектура](docs/ARCHITECTURE.md)
- [База данных](docs/DATABASE.md)
- [API](docs/API.md)
- [Безопасность](docs/SECURITY.md)
- [Тестирование](docs/TESTING.md)
- [Развёртывание](docs/DEPLOYMENT.md)
- [Статус разработки](docs/DEVELOPMENT_STATUS.md)
