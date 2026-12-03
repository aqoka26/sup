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

Необязательно: `RELAY_SECRET` — общий секрет с ретранслятором для доступа из России, см. [RUSSIA_ACCESS.md](RUSSIA_ACCESS.md).
В сборке приложения `EXPO_PUBLIC_API_MIRRORS` — запасные адреса API через запятую.

В `wrangler.jsonc → env.<name>.vars`: `GOOGLE_CLIENT_IDS` (client ID Android/iOS/Web из Google Cloud Console), `CORS_ORIGINS`.

## 3. Миграции и деплой

```bash
pnpm exec wrangler d1 migrations apply volt-fit-db-staging --remote --env staging
pnpm exec wrangler deploy --env staging
curl https://volt-fit-api-staging.<subdomain>.workers.dev/api/v1/health
```

Перед миграцией production — резервная копия: `wrangler d1 export volt-fit-db-production --remote --output backup.sql`.
Откат D1 — Time Travel: `wrangler d1 time-travel restore volt-fit-db-production --timestamp <ISO>`.

### Админ-панель

Статический SPA на Cloudflare Workers Assets (`apps/admin/wrangler.jsonc`, воркер `volt-fit-admin`):

```bash
cd apps/admin
VITE_API_URL=https://<api-host>/api/v1 pnpm build && npx wrangler deploy
```

Адрес панели нужно добавить в `CORS_ORIGINS` API и в `connect-src` файла `apps/admin/public/_headers`.
Первого владельца назначают один раз командой `wrangler d1 execute … INSERT INTO user_roles (user_id, role, created_at)`;
при первом входе панель попросит включить двухфакторную защиту.

### Публичный сайт

```bash
cd apps/website
VOLT_API_URL=https://<api-host>/api/v1 pnpm deploy
```

Сборка (`scripts/build.mjs`) вставляет страницы из `src/pages` в общий шаблон и пишет `_headers` с CSP под адрес
API. Адрес сайта нужно добавить в `CORS_ORIGINS` API и в `EXPO_PUBLIC_SITE_URL` приложения (ссылки на документы).

## 4. CI

- `.github/workflows/ci.yml` — lint, формат, типы, миграции, тесты, сборка админ-панели и JS-бандла Android, `pnpm audit` на каждый PR.
- `.github/workflows/android.yml` — release-APK (и AAB при наличии ключа загрузки) на каждый push в `main`, затрагивающий приложение, и вручную.
- `.github/workflows/deploy-staging.yml` — только вручную; нужны секреты репозитория `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`.
- `.github/workflows/deploy-production.yml` — только вручную, с вводом слова `production`, из `main`, через окружение
  GitHub `production` (включи в нём Required reviewers). Перед миграциями — `wrangler d1 export` в артефакт (30 дней);
  после деплоя — проверка `/health` по переменной окружения `PRODUCTION_API_URL`.
- Production-деплой автоматически не выполняется.

## 5. Android (EAS)

`apps/mobile/eas.json`: профили `development` (dev client, APK), `preview` (APK для установки на телефон),
`production` (AAB для Google Play). Адрес API передаётся через `EXPO_PUBLIC_API_URL` (по умолчанию — development Worker).
Секретов в приложении нет.

### Вариант 1. GitHub Actions (без аккаунта Expo)

Workflow «Android build»: `expo prebuild` → `./gradlew assembleRelease bundleRelease` на раннере GitHub.
Запуск: Actions → Android build → Run workflow (или автоматически при изменениях приложения в `main`).
Результат — артефакт `volt-fit-ai-apk-<номер>` с APK. APK подписан отладочным ключом: ставится на телефон
(«Установка из неизвестных источников»), но не подходит для Google Play. `versionCode` = номер запуска.

AAB для Google Play: создай ключ загрузки один раз и сохрани его вне репозитория.

```bash
keytool -genkeypair -v -keystore upload.jks -alias upload -keyalg RSA -keysize 2048 -validity 10000
base64 -w0 upload.jks   # значение секрета ANDROID_UPLOAD_KEYSTORE_BASE64
```

Секреты репозитория: `ANDROID_UPLOAD_KEYSTORE_BASE64`, `ANDROID_UPLOAD_KEYSTORE_PASSWORD`,
`ANDROID_UPLOAD_KEY_ALIAS`, `ANDROID_UPLOAD_KEY_PASSWORD`. С ними workflow публикует артефакт
`volt-fit-ai-aab-<номер>`, подписанный ключом загрузки (в Google Play включается App Signing).

### Вариант 2. EAS (облачная сборка Expo)

```bash
cd apps/mobile
npx eas-cli login              # нужен аккаунт expo.dev (или EXPO_TOKEN в переменных окружения)
npx eas-cli init               # привяжет проект к expo.dev
npx eas-cli build -p android --profile preview      # APK
npx eas-cli build -p android --profile production   # AAB
```

Иконки генерируются из векторного знака: `node apps/mobile/scripts/generate-icons.mjs`.
