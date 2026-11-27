# Развёртывание

> Окружение development развёрнуто 2026-11-27 (см. DEVELOPMENT_STATUS.md). staging и production ещё не создавались.

## 1. Ресурсы Cloudflare (один раз на окружение)

```bash
cd workers/api
pnpm exec wrangler login

# D1
pnpm exec wrangler d1 create volt-fit-db                 # development
pnpm exec wrangler d1 create volt-fit-db-staging
pnpm exec wrangler d1 create volt-fit-db-production
# → впиши database_id в wrangler.jsonc (корень, env.staging, env.production)

# KV (кэш)
pnpm exec wrangler kv namespace create CACHE
pnpm exec wrangler kv namespace create CACHE --env staging
pnpm exec wrangler kv namespace create CACHE --env production
# → впиши id в wrangler.jsonc

# KV для файлов (используется, пока R2 не подключён)
pnpm exec wrangler kv namespace create MEDIA_KV
# → впиши id в wrangler.jsonc

# R2 (необязательно; требует включения R2 в панели Cloudflare)
pnpm exec wrangler r2 bucket create volt-fit-media-private
pnpm exec wrangler r2 bucket create volt-fit-media-public
# → раскомментируй r2_buckets в wrangler.jsonc
```

## 2. Секреты и переменные

```bash
openssl rand -base64 48 | pnpm exec wrangler secret put AUTH_SECRET --env staging
```

В `wrangler.jsonc → env.<name>.vars`: `GOOGLE_CLIENT_IDS` (client ID Android/iOS/Web из Google Cloud Console), `CORS_ORIGINS`.

## 3. Миграции и деплой

```bash
pnpm exec wrangler d1 migrations apply volt-fit-db-staging --remote --env staging
pnpm exec wrangler deploy --env staging
curl https://volt-fit-api-staging.<subdomain>.workers.dev/api/v1/health
```

Перед миграцией production — резервная копия: `wrangler d1 export volt-fit-db-production --remote --output backup.sql`.
Откат D1 — Time Travel: `wrangler d1 time-travel restore volt-fit-db-production --timestamp <ISO>`.

## 4. CI

- `.github/workflows/ci.yml` — lint, формат, типы, миграции, тесты, `pnpm audit` на каждый PR.
- `.github/workflows/deploy-staging.yml` — только вручную; нужны секреты репозитория `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- Production-деплой автоматически не выполняется.

## 5. Android (EAS)

`apps/mobile/eas.json`: профили `development` (dev client, APK), `preview` (APK для установки на телефон),
`production` (AAB для Google Play). Адрес API передаётся через `EXPO_PUBLIC_API_URL` (по умолчанию — development Worker).
Секретов в приложении нет.

```bash
cd apps/mobile
npx eas-cli login              # нужен аккаунт expo.dev
npx eas-cli init               # привяжет проект к expo.dev
npx eas-cli build -p android --profile preview
```

Сборка APK ещё не выполнялась: нужен аккаунт expo.dev владельца.
