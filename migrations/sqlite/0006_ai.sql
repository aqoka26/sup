-- VOLT FIT AI — local SQLite, part 6: AI features (stage 4).

-- Программы пользователя (в том числе составленные ИИ) хранятся рядом со встроенными;
-- обновление каталога заменяет только встроенные.
ALTER TABLE program_cache ADD COLUMN owner TEXT NOT NULL DEFAULT 'catalog' CHECK (owner IN ('catalog', 'user'));
