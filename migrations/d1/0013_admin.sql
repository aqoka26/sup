-- Административная панель: двухфакторная проверка (TOTP) для ролей moderator/admin/owner,
-- отметка проверки в сессии и журнал технических ошибок для сводки.

CREATE TABLE user_mfa (
  user_id     TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  -- Секрет TOTP зашифрован AES-GCM ключом, выведенным из AUTH_SECRET (HKDF).
  secret_enc  TEXT NOT NULL,
  enabled     INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  -- Номер последнего принятого 30-секундного шага: повтор того же кода отклоняется.
  last_step   INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

ALTER TABLE sessions ADD COLUMN mfa_verified_at TEXT;

-- Ошибки 5xx без тел запросов и персональных данных; хранятся 30 дней.
CREATE TABLE error_logs (
  id          TEXT PRIMARY KEY,
  request_id  TEXT,
  method      TEXT NOT NULL,
  route       TEXT NOT NULL,
  status      INTEGER NOT NULL,
  code        TEXT NOT NULL,
  message     TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX error_logs_created_idx ON error_logs (created_at);
