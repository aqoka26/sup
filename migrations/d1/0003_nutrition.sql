-- VOLT FIT AI — D1 schema, part 3: products, diary, recipes, meal plans, water.

CREATE TABLE products (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  brand           TEXT,
  source          TEXT NOT NULL CHECK (source IN ('catalog', 'open_food_facts', 'user', 'label_ocr', 'admin')),
  source_ref      TEXT,                    -- e.g. OFF product code
  source_license  TEXT,                    -- e.g. 'ODbL-1.0' for Open Food Facts
  base_unit       TEXT NOT NULL DEFAULT 'g' CHECK (base_unit IN ('g', 'ml')),
  serving_size    REAL CHECK (serving_size IS NULL OR serving_size > 0),
  package_size    REAL CHECK (package_size IS NULL OR package_size > 0),
  density_g_per_ml REAL CHECK (density_g_per_ml IS NULL OR density_g_per_ml > 0),
  ingredients_text TEXT,
  allergens_json  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allergens_json)),
  image_url       TEXT,
  moderation_status TEXT NOT NULL DEFAULT 'approved' CHECK (moderation_status IN ('pending', 'approved', 'rejected')),
  fetched_at      TEXT,                    -- for external-source freshness
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX products_name_idx ON products (name COLLATE NOCASE);
CREATE UNIQUE INDEX products_source_ref_uq ON products (source, source_ref) WHERE source_ref IS NOT NULL;

-- Nutrition per 100 g / 100 ml of base unit. NULL = unknown (never coerced to 0).
CREATE TABLE product_nutrition (
  product_id      TEXT PRIMARY KEY REFERENCES products (id) ON DELETE CASCADE,
  calories        REAL CHECK (calories IS NULL OR calories BETWEEN 0 AND 950),
  protein_g       REAL CHECK (protein_g IS NULL OR protein_g BETWEEN 0 AND 100),
  fat_g           REAL CHECK (fat_g IS NULL OR fat_g BETWEEN 0 AND 100),
  carbs_g         REAL CHECK (carbs_g IS NULL OR carbs_g BETWEEN 0 AND 100),
  fiber_g         REAL CHECK (fiber_g IS NULL OR fiber_g BETWEEN 0 AND 100),
  sugar_g         REAL CHECK (sugar_g IS NULL OR sugar_g BETWEEN 0 AND 100),
  salt_g          REAL CHECK (salt_g IS NULL OR salt_g BETWEEN 0 AND 100),
  saturated_fat_g REAL CHECK (saturated_fat_g IS NULL OR saturated_fat_g BETWEEN 0 AND 100),
  micronutrients_json TEXT CHECK (micronutrients_json IS NULL OR json_valid(micronutrients_json))
);

CREATE TABLE product_barcodes (
  gtin14     TEXT PRIMARY KEY CHECK (length(gtin14) = 14),
  product_id TEXT NOT NULL REFERENCES products (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);
CREATE INDEX product_barcodes_product_idx ON product_barcodes (product_id);

-- User-created products (private to the owner; copied into products only via moderation).
CREATE TABLE user_products (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name            TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  brand           TEXT,
  gtin14          TEXT CHECK (gtin14 IS NULL OR length(gtin14) = 14),
  base_unit       TEXT NOT NULL DEFAULT 'g' CHECK (base_unit IN ('g', 'ml')),
  serving_size    REAL,
  density_g_per_ml REAL,
  nutrition_json  TEXT NOT NULL CHECK (json_valid(nutrition_json)),
  allergens_json  TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allergens_json)),
  source          TEXT NOT NULL DEFAULT 'user_input' CHECK (source IN ('user_input', 'label_ocr')),
  version         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX user_products_user_idx ON user_products (user_id, updated_at);
CREATE INDEX user_products_gtin_idx ON user_products (user_id, gtin14);

CREATE TABLE meal_types (
  id         TEXT PRIMARY KEY,
  -- NULL user_id = built-in meal (breakfast/lunch/dinner/snack).
  user_id    TEXT REFERENCES users (id) ON DELETE CASCADE,
  code       TEXT NOT NULL CHECK (code IN ('breakfast', 'lunch', 'dinner', 'snack', 'custom')),
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE food_entries (
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  local_date      TEXT NOT NULL,
  meal_type_id    TEXT NOT NULL REFERENCES meal_types (id),
  product_id      TEXT REFERENCES products (id) ON DELETE SET NULL,
  user_product_id TEXT REFERENCES user_products (id) ON DELETE SET NULL,
  recipe_id       TEXT,
  name            TEXT NOT NULL,
  amount          REAL NOT NULL CHECK (amount >= 0),
  unit            TEXT NOT NULL CHECK (unit IN ('g', 'ml', 'serving', 'kcal_quick')),
  -- Snapshot of nutrition for THIS entry at the time it was logged (history stays stable).
  calories        REAL,
  protein_g       REAL,
  fat_g           REAL,
  carbs_g         REAL,
  fiber_g         REAL,
  sugar_g         REAL,
  salt_g          REAL,
  saturated_fat_g REAL,
  source          TEXT NOT NULL CHECK (source IN ('database', 'user_input', 'label_ocr', 'photo_estimate', 'menu', 'receipt', 'recipe', 'quick_add')),
  is_estimate     INTEGER NOT NULL DEFAULT 0 CHECK (is_estimate IN (0, 1)),
  eaten_at        TEXT NOT NULL,
  version         INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  deleted_at      TEXT
);
CREATE INDEX food_entries_user_date_idx ON food_entries (user_id, local_date);
CREATE INDEX food_entries_user_updated_idx ON food_entries (user_id, updated_at);

CREATE TABLE recipes (
  id               TEXT PRIMARY KEY,
  user_id          TEXT REFERENCES users (id) ON DELETE CASCADE,  -- NULL = catalog recipe
  title_ru         TEXT NOT NULL,
  title_en         TEXT,
  description      TEXT,
  prep_time_min    INTEGER CHECK (prep_time_min IS NULL OR prep_time_min BETWEEN 0 AND 1440),
  difficulty       TEXT CHECK (difficulty IN ('easy', 'medium', 'hard')),
  servings         INTEGER NOT NULL DEFAULT 1 CHECK (servings BETWEEN 1 AND 50),
  cooked_yield_g   REAL CHECK (cooked_yield_g IS NULL OR cooked_yield_g > 0),
  steps_json       TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(steps_json)),
  substitutions_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(substitutions_json)),
  tags_json        TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags_json)),
  allergens_json   TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(allergens_json)),
  image_media_id   TEXT,
  status           TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'archived')),
  version          INTEGER NOT NULL DEFAULT 1,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT
);
CREATE INDEX recipes_user_idx ON recipes (user_id, updated_at);

CREATE TABLE recipe_ingredients (
  id           TEXT PRIMARY KEY,
  recipe_id    TEXT NOT NULL REFERENCES recipes (id) ON DELETE CASCADE,
  product_id   TEXT REFERENCES products (id),
  name         TEXT NOT NULL,
  grams        REAL NOT NULL CHECK (grams > 0),
  sort_order   INTEGER NOT NULL DEFAULT 0,
  optional     INTEGER NOT NULL DEFAULT 0 CHECK (optional IN (0, 1))
);
CREATE INDEX recipe_ingredients_recipe_idx ON recipe_ingredients (recipe_id, sort_order);

CREATE TABLE favorite_products (
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  product_id      TEXT REFERENCES products (id) ON DELETE CASCADE,
  user_product_id TEXT REFERENCES user_products (id) ON DELETE CASCADE,
  created_at      TEXT NOT NULL,
  CHECK ((product_id IS NULL) <> (user_product_id IS NULL))
);
CREATE UNIQUE INDEX favorite_products_uq ON favorite_products (user_id, coalesce(product_id, ''), coalesce(user_product_id, ''));

CREATE TABLE favorite_recipes (
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  recipe_id  TEXT NOT NULL REFERENCES recipes (id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  PRIMARY KEY (user_id, recipe_id)
);

CREATE TABLE meal_plans (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  source      TEXT NOT NULL CHECK (source IN ('user', 'ai_generated')),
  targets_json TEXT CHECK (targets_json IS NULL OR json_valid(targets_json)),
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (start_date <= end_date)
);
CREATE INDEX meal_plans_user_idx ON meal_plans (user_id, start_date);

CREATE TABLE meal_plan_items (
  id           TEXT PRIMARY KEY,
  meal_plan_id TEXT NOT NULL REFERENCES meal_plans (id) ON DELETE CASCADE,
  local_date   TEXT NOT NULL,
  meal_code    TEXT NOT NULL CHECK (meal_code IN ('breakfast', 'lunch', 'dinner', 'snack', 'custom')),
  recipe_id    TEXT REFERENCES recipes (id),
  product_id   TEXT REFERENCES products (id),
  title        TEXT NOT NULL,
  grams        REAL,
  nutrition_json TEXT CHECK (nutrition_json IS NULL OR json_valid(nutrition_json)),
  sort_order   INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX meal_plan_items_plan_idx ON meal_plan_items (meal_plan_id, local_date);

CREATE TABLE shopping_lists (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  meal_plan_id TEXT REFERENCES meal_plans (id) ON DELETE SET NULL,
  title        TEXT NOT NULL,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT
);
CREATE INDEX shopping_lists_user_idx ON shopping_lists (user_id);

CREATE TABLE shopping_list_items (
  id               TEXT PRIMARY KEY,
  shopping_list_id TEXT NOT NULL REFERENCES shopping_lists (id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  quantity         REAL,
  unit             TEXT,
  checked          INTEGER NOT NULL DEFAULT 0 CHECK (checked IN (0, 1)),
  sort_order       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX shopping_list_items_list_idx ON shopping_list_items (shopping_list_id, sort_order);

CREATE TABLE water_entries (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  local_date  TEXT NOT NULL,
  amount_ml   INTEGER NOT NULL CHECK (amount_ml BETWEEN 1 AND 5000),
  consumed_at TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT
);
CREATE INDEX water_entries_user_date_idx ON water_entries (user_id, local_date);
CREATE INDEX water_entries_user_updated_idx ON water_entries (user_id, updated_at);
