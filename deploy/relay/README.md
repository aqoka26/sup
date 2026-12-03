# Ретранслятор для России

Подробности и причины — в [docs/RUSSIA_ACCESS.md](../../docs/RUSSIA_ACCESS.md).

1. Арендуйте самый простой VPS у российского хостера (1 vCPU, 1 ГБ RAM, Ubuntu 24.04). Возьмите
   посуточную или почасовую оплату на время проверки.
2. На сервере: `curl -fsSLO https://raw.githubusercontent.com/aqoka26/sup/main/deploy/relay/check-upstream.sh && bash check-upstream.sh`.
   Если вывод «ПЛОХО» — этот хостер не подходит, попробуйте другого.
3. Направьте A-запись домена (например, `api.вашдомен.ru`) на IP сервера.
4. Установите Docker (`curl -fsSL https://get.docker.com | sh`), скопируйте эту папку на сервер,
   создайте `.env` из `.env.example` и впишите домен и секрет.
5. `docker compose up -d`. Caddy сам получит сертификат Let's Encrypt.
6. Проверка: `curl https://api.вашдомен.ru/api/v1/health`.
7. Секрет в API: `cd workers/api && npx wrangler secret put RELAY_SECRET` (то же значение).
8. Адрес ретранслятора — в переменную сборки `EXPO_PUBLIC_API_MIRRORS`, затем новая сборка APK.
