#!/usr/bin/env bash
# Проверяет с этого сервера, что Cloudflare отдаёт большие ответы без обрыва.
# Запускать ДО настройки ретранслятора: если проверка не проходит, у хостера ограничение
# действует и в дата-центре, и ретранслятор здесь не поможет.
set -uo pipefail
UPSTREAM_URL="${UPSTREAM_URL:-https://volt-fit-api.aqoka26.workers.dev}"
# Файл около 130 КБ на CDN Cloudflare: ограничение обрывает ответы после ~16 КБ.
BIG_URL="https://cdnjs.cloudflare.com/ajax/libs/react-dom/18.3.1/umd/react-dom.production.min.js"

if curl -fsS --max-time 15 "$UPSTREAM_URL/api/v1/health" >/dev/null; then
  echo "API отвечает: $UPSTREAM_URL"
else
  echo "ПЛОХО: API не отвечает с этого сервера." >&2
  exit 1
fi

ok=0
for i in 1 2 3 4 5; do
  if size=$(curl -sS --max-time 20 -o /dev/null -w '%{size_download}' "$BIG_URL"); then
    echo "Попытка $i: получено $size байт"
    if [ "$size" -gt 65536 ]; then ok=$((ok + 1)); fi
  else
    echo "Попытка $i: ошибка или обрыв соединения"
  fi
done
if [ "$ok" -ge 4 ]; then
  echo "OK: Cloudflare доступен с этого сервера без ограничения."
else
  echo "ПЛОХО: большие ответы обрываются. Этот хостинг не подходит для ретранслятора." >&2
  exit 1
fi
