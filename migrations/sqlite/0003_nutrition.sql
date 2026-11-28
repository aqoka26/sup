-- VOLT FIT AI — local SQLite schema v3: nutrition diary, products and recipes.

-- Собственные продукты пользователя (синхронизируются, сущность user_products).
CREATE TABLE user_products (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  brand            TEXT,
  gtin14           TEXT,
  base_unit        TEXT NOT NULL DEFAULT 'g',
  serving_size     REAL,
  density_g_per_ml REAL,
  nutrition_json   TEXT NOT NULL,
  allergens_json   TEXT NOT NULL DEFAULT '[]',
  source           TEXT NOT NULL DEFAULT 'user_input',
  version          INTEGER NOT NULL DEFAULT 0,
  sync_status      TEXT NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('synced', 'pending', 'syncing', 'failed', 'conflict')),
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE INDEX user_products_gtin_idx ON user_products (gtin14) WHERE deleted_at IS NULL;

-- Происхождение записи кэша продуктов: catalog — встроенный каталог (заменяется при обновлении),
-- off — товар, найденный по штрихкоду в Open Food Facts через сервер (сохраняется).
ALTER TABLE product_cache ADD COLUMN origin TEXT NOT NULL DEFAULT 'catalog' CHECK (origin IN ('catalog', 'off'));
ALTER TABLE product_cache ADD COLUMN category TEXT;

-- Рецепты каталога (объект рецепта с ингредиентами).
CREATE TABLE recipe_cache (
  id           TEXT PRIMARY KEY,
  data_json    TEXT NOT NULL,
  title_search TEXT NOT NULL
);

-- Избранное питания (локально на устройстве): продукты, свои продукты и рецепты.
CREATE TABLE food_favorites (
  kind       TEXT NOT NULL CHECK (kind IN ('product', 'user_product', 'recipe')),
  ref_id     TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (kind, ref_id)
);

-- Сохранённые блюда: набор позиций приёма пищи для повторного добавления одним нажатием.
CREATE TABLE saved_meals (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  items_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX food_entries_recent_idx ON food_entries (eaten_at) WHERE deleted_at IS NULL;

UPDATE schema_meta SET value = '3' WHERE key = 'schema_version';
