# Доступ из России без VPN

## Проблема

С июня 2025 года российские провайдеры ограничивают соединения с Cloudflare: обрываются ответы
больше примерно 16 КБ, часть запросов не проходит совсем. API (`*.workers.dev`) работает на
Cloudflare Workers, поэтому без VPN приложение в России может не синхронизироваться и не
открывать ИИ-чат.

Поменять это внутри Cloudflare нельзя: нужен адрес вне Cloudflare, через который приложение
ходит к API.

## Что уже сделано в коде

1. **Зеркала API в приложении.** `EXPO_PUBLIC_API_MIRRORS` — список адресов через запятую.
   Клиент (`apps/mobile/src/core/api/client.ts`) пробует основной адрес, а при сетевой ошибке
   или таймауте:
   - GET/HEAD сразу повторяет на следующем адресе;
   - изменяющие запросы (POST/PATCH/DELETE) не повторяются автоматически, чтобы не создать
     дубль, но следующий запрос пойдёт уже на рабочий адрес. Синхронизация идемпотентна
     (`Idempotency-Key`), поэтому повтор безопасен.
2. **Реальный IP клиента за ретранслятором.** Лимиты частоты в API считаются по IP. Если
   запросы идут через ретранслятор, API доверяет заголовку `X-Relay-Client-IP` только при
   правильном `X-Relay-Secret` (секрет воркера `RELAY_SECRET`). Без секрета заголовок
   игнорируется.

## Что нужно развернуть

**Бесплатный вариант (выбран):** функция Yandex Cloud за API Gateway в рамках free tier — см.
[`deploy/yandex`](../deploy/yandex/README.md). Функция передаёт настоящий IP клиента, так что
лимиты частоты работают по пользователям.

**Вариант с сервером:** готовый комплект (Caddy в Docker и скрипт проверки) лежит в
[`deploy/relay`](../deploy/relay/README.md).

**Сначала проверка.** На части российских хостингов ограничение Cloudflare действует и в
дата-центре. Тогда ретранслятор не поможет. `deploy/relay/check-upstream.sh` скачивает с сервера
файл ~130 КБ с CDN Cloudflare пять раз; если ответы обрываются, хостер не подходит.

**Персональные данные.** Через сервер в РФ проходят запросы пользователей (в том числе данные о
здоровье, в зашифрованном TLS виде до сервера). Это нужно отразить в политике
конфиденциальности до публикации.

Ретранслятор (обратный прокси) на сервере вне Cloudflare, доступном из России без VPN.
Варианты: VPS в Европе/Азии у провайдера, который не за Cloudflare, или российский хостинг.

### Пример: Caddy

```caddy
api.example.ru {
    reverse_proxy https://volt-fit-api.aqoka26.workers.dev {
        header_up Host volt-fit-api.aqoka26.workers.dev
        header_up X-Relay-Client-IP {remote_host}
        header_up X-Relay-Secret {env.RELAY_SECRET}
        header_up -X-Forwarded-For
    }
}
```

Caddy сам получит TLS-сертификат. Запуск: `RELAY_SECRET=... caddy run`.

### Пример: nginx

```nginx
server {
    listen 443 ssl http2;
    server_name api.example.ru;
    # ssl_certificate ... (например, certbot)

    location / {
        proxy_pass https://volt-fit-api.aqoka26.workers.dev;
        proxy_ssl_server_name on;
        proxy_set_header Host volt-fit-api.aqoka26.workers.dev;
        proxy_set_header X-Relay-Client-IP $remote_addr;
        proxy_set_header X-Relay-Secret "<секрет из менеджера секретов>";
        proxy_buffering off;          # для потоковых ответов ИИ-чата
        proxy_read_timeout 120s;
    }
}
```

Важно: связь «ретранслятор → Cloudflare» идёт уже не из России, поэтому ограничение её не
затрагивает.

### Секрет

Секрет придумывает и задаёт владелец, в чат его не пишем:

```sh
cd workers/api
npx wrangler secret put RELAY_SECRET
```

То же значение кладётся в конфиг ретранслятора.

### Сборка приложения

В переменных сборки (GitHub Actions → Variables, или локально):

```
EXPO_PUBLIC_API_MIRRORS=https://api.example.ru
```

После этого нужна новая сборка APK.

## Проверка

```sh
curl -s https://api.example.ru/health
```

С телефона в России без VPN: вход, синхронизация, ИИ-чат.

## Ограничения

- Ретранслятор видит трафик в открытом виде после TLS-терминации: это сервер владельца, его
  нужно обновлять и защищать так же, как API.
- Если российский хостинг — данные пользователей проходят через сервер в РФ; учитывайте это
  в политике конфиденциальности.
