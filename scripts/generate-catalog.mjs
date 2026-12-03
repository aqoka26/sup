// Генерирует миграции каталогов из migrations/seed/*.mjs:
//   0008_exercise_catalog.sql  — упражнения и программы;
//   0009_nutrition_catalog.sql — базовые продукты и рецепты.
// `node scripts/generate-catalog.mjs --check` — проверяет, что файлы актуальны (используется в migrations:check).
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXERCISES } from '../migrations/seed/exercises.mjs';
import {
  EQUIPMENT_EXTRA,
  EXERCISES_EXTRA,
  EXTRA_ALTERNATIVES,
} from '../migrations/seed/exercises-extra.mjs';
import { PROGRAMS } from '../migrations/seed/programs.mjs';
import { ALLERGENS, PRODUCT_CATEGORIES, PRODUCTS } from '../migrations/seed/products.mjs';
import { PRODUCTS_EXTRA } from '../migrations/seed/products-extra.mjs';
import { RECIPES } from '../migrations/seed/recipes.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const TS = '2026-11-27T00:00:00.000Z';

const q = (v) =>
  v === null || v === undefined
    ? 'NULL'
    : typeof v === 'number'
      ? String(v)
      : `'${String(v).replaceAll("'", "''")}'`;
const json = (v) => q(JSON.stringify(v));

const HOME_EQUIPMENT = new Set([
  'none',
  'dumbbell',
  'kettlebell',
  'resistance_band',
  'pull_up_bar',
  'jump_rope',
  'bench',
  'parallettes',
  'rings',
  'medicine_ball',
]);
const OUTDOOR_EQUIPMENT = new Set([
  'none',
  'pull_up_bar',
  'jump_rope',
  'resistance_band',
  'parallettes',
  'rings',
]);

const PRECAUTIONS = {
  hinge: ['Держи спину нейтральной; при боли в пояснице остановись и снизь вес'],
  squat: ['При боли в коленях уменьши глубину и вес, проверь положение стоп'],
  lunge: ['При боли в коленях укороти амплитуду или выбери обратные выпады'],
  push: ['При боли в плече сократи амплитуду и не опускай вес ниже комфортной точки'],
  pull: ['Не дёргай вес рывком; при боли в локтях снизь нагрузку'],
  locomotion: [
    'Начинай с разминки и умеренного темпа; при боли в груди или головокружении остановись',
  ],
  default: ['Работай без боли; при неприятных ощущениях прекрати упражнение'],
};

const BREATHING = {
  strength: 'Выдох на усилии, вдох на возвращении',
  plyometric: 'Выдох на прыжке, вдох при приземлении',
  functional: 'Ровное дыхание, без задержки',
  cardio: 'Ровное ритмичное дыхание',
  mobility: 'Медленное дыхание, движение на выдохе',
  stretching: 'Глубокое спокойное дыхание, расслабление на выдохе',
};

function locations(eq) {
  const loc = ['gym'];
  if (eq.every((e) => HOME_EQUIPMENT.has(e))) loc.push('home');
  if (eq.every((e) => OUTDOOR_EQUIPMENT.has(e))) loc.push('outdoor');
  return loc;
}

function exerciseSql(e, ts, lines) {
  const [
    slug,
    ru,
    en,
    muscle,
    secondary,
    type,
    load,
    diff,
    pattern,
    pos,
    eq,
    desc,
    steps,
    mistakes,
    extra = {},
  ] = e;
  const technique = { steps, tracking: extra.track ?? (type === 'cardio' ? 'cardio' : 'reps') };
  lines.push(
    `INSERT INTO exercises (id, slug, name_ru, name_en, description_ru, primary_muscle_id, exercise_type, load_type, bodyweight_factor, difficulty, movement_pattern, body_position, unilateral, locations_json, technique_json, breathing_ru, common_mistakes_json, precautions_json, status, version, created_at, updated_at) VALUES (` +
      [
        q(slug),
        q(slug),
        q(ru),
        q(en),
        q(desc),
        q(muscle),
        q(type),
        q(load),
        q(extra.bw ?? null),
        q(diff),
        q(pattern),
        q(pos),
        extra.uni ? 1 : 0,
        json(locations(eq)),
        json(technique),
        q(BREATHING[type]),
        json(mistakes),
        json(PRECAUTIONS[pattern] ?? PRECAUTIONS.default),
        q('published'),
        1,
        q(ts),
        q(ts),
      ].join(', ') +
      ');',
  );
  lines.push(
    `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (${q(slug)}, ${q(muscle)}, 'primary', 1);`,
  );
  for (const m of secondary)
    lines.push(
      `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (${q(slug)}, ${q(m)}, 'secondary', 0.5);`,
    );
  for (const item of eq)
    lines.push(
      `INSERT INTO exercise_equipment (exercise_id, equipment_id) VALUES (${q(slug)}, ${q(item)});`,
    );
}

export function buildTrainingSql() {
  const lines = [
    '-- Сгенерировано scripts/generate-catalog.mjs из migrations/seed. Не редактировать вручную.',
    '-- Каталог упражнений и встроенные программы тренировок.',
    '',
    "ALTER TABLE workout_programs ADD COLUMN level TEXT CHECK (level IS NULL OR level IN ('beginner', 'intermediate', 'advanced'));",
    "ALTER TABLE workout_programs ADD COLUMN locations_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(locations_json));",
    'ALTER TABLE workout_programs ADD COLUMN days_per_week INTEGER CHECK (days_per_week IS NULL OR days_per_week BETWEEN 1 AND 7);',
    '',
  ];
  const slugs = new Set(EXERCISES.map((e) => e[0]));
  for (const e of EXERCISES) exerciseSql(e, TS, lines);
  for (const e of EXERCISES) {
    for (const alt of e[14]?.alts ?? []) {
      if (!slugs.has(alt)) throw new Error(`Unknown alternative ${alt} for ${e[0]}`);
      lines.push(
        `INSERT INTO exercise_alternatives (exercise_id, alternative_id) VALUES (${q(e[0])}, ${q(alt)});`,
      );
    }
  }
  lines.push('');
  for (const p of PROGRAMS) {
    const pid = `prog_${p.key}`;
    lines.push(
      `INSERT INTO workout_programs (id, user_id, name, description, split_type, goal_type, duration_weeks, source, is_active, version, created_at, updated_at, level, locations_json, days_per_week) VALUES (` +
        [
          q(pid),
          'NULL',
          q(p.name),
          q(p.description),
          q(p.split),
          q(p.goal),
          p.weeks,
          q('catalog'),
          0,
          1,
          q(TS),
          q(TS),
          q(p.level),
          json(p.locations),
          p.days.length,
        ].join(', ') +
        ');',
    );
    p.days.forEach((d, di) => {
      const did = `${pid}_d${di}`;
      lines.push(
        `INSERT INTO program_days (id, program_id, day_index, weekday, name) VALUES (${q(did)}, ${q(pid)}, ${di}, NULL, ${q(d.name)});`,
      );
      d.ex.forEach(([slug, sets, repMin, repMax, rest], ei) => {
        if (!slugs.has(slug)) throw new Error(`Unknown exercise ${slug} in ${pid}`);
        lines.push(
          `INSERT INTO program_exercises (id, program_day_id, exercise_id, sort_order, working_sets, rep_min, rep_max, rest_sec) VALUES (${q(`${did}_e${ei}`)}, ${q(did)}, ${q(slug)}, ${ei}, ${sets}, ${repMin}, ${repMax}, ${rest});`,
        );
      });
    });
  }
  return lines.join('\n') + '\n';
}

const NUTRIENT_COLUMNS = [
  'calories',
  'protein_g',
  'fat_g',
  'carbs_g',
  'fiber_g',
  'sugar_g',
  'salt_g',
  'saturated_fat_g',
];
const MEAT_FISH = new Set(['meat', 'fish']);
/** Должна совпадать с searchKey в workers/api/src/repositories/products.ts. */
const searchKey = (...parts) =>
  parts
    .filter(Boolean)
    .join(' ')
    .toLocaleLowerCase('ru')
    .replaceAll('ё', 'е')
    .replace(/\s+/g, ' ')
    .trim();

/** Сумма нутриента по ингредиентам; null, если хотя бы у одного значение неизвестно. */
function recipeTotals(recipe, byId) {
  const totals = Object.fromEntries(NUTRIENT_COLUMNS.map((k) => [k, 0]));
  for (const [slug, grams] of recipe.ingredients) {
    const p = byId.get(slug);
    NUTRIENT_COLUMNS.forEach((k, i) => {
      const v = p[4 + i];
      totals[k] = totals[k] === null || v === null ? null : totals[k] + (v * grams) / 100;
    });
  }
  return totals;
}

export function computedRecipeTags(recipe, byId) {
  const t = recipeTotals(recipe, byId);
  const tags = new Set(recipe.tags);
  const kcalServing = t.calories / recipe.servings;
  const proteinShare = (t.protein_g * 4) / Math.max(t.calories, 1);
  if (proteinShare >= 0.25 && t.protein_g / recipe.servings >= 15) tags.add('high_protein');
  if (recipe.time <= 15) tags.add('quick');
  if (recipe.ingredients.every(([slug]) => !MEAT_FISH.has(byId.get(slug)[3])))
    tags.add('vegetarian');
  if (kcalServing < 450 && proteinShare >= 0.25) tags.add('fat_loss');
  if (kcalServing >= 500) tags.add('mass_gain');
  return [...tags].sort();
}

function productSql(p, byId, ts, lines) {
  const [slug, ru, en, category, ...rest] = p;
  if (byId.has(slug)) throw new Error(`Duplicate product ${slug}`);
  if (!(category in PRODUCT_CATEGORIES)) throw new Error(`Unknown category ${category}`);
  const extra = rest[8] ?? {};
  for (const a of extra.allergens ?? [])
    if (!(a in ALLERGENS)) throw new Error(`Unknown allergen ${a} in ${slug}`);
  byId.set(slug, p);
  const id = `p_${slug}`;
  lines.push(
    `INSERT INTO products (id, name, brand, source, source_ref, source_license, base_unit, serving_size, package_size, density_g_per_ml, ingredients_text, allergens_json, image_url, moderation_status, fetched_at, created_at, updated_at, name_en, category, serving_label, name_search) VALUES (` +
      [
        q(id),
        q(ru),
        'NULL',
        q('catalog'),
        'NULL',
        'NULL',
        q('g'),
        q(extra.serving ?? null),
        'NULL',
        q(extra.density ?? null),
        'NULL',
        json(extra.allergens ?? []),
        'NULL',
        q('approved'),
        'NULL',
        q(ts),
        q(ts),
        q(en),
        q(category),
        q(extra.servingLabel ?? null),
        q(searchKey(ru, en)),
      ].join(', ') +
      ');',
  );
  lines.push(
    `INSERT INTO product_nutrition (product_id, ${NUTRIENT_COLUMNS.join(', ')}) VALUES (${q(id)}, ${rest
      .slice(0, 8)
      .map(q)
      .join(', ')});`,
  );
}

export function buildNutritionSql() {
  const lines = [
    '-- Сгенерировано scripts/generate-catalog.mjs из migrations/seed. Не редактировать вручную.',
    '-- Базовые продукты (на 100 г, справочные значения) и стартовая книга рецептов.',
    '',
    'ALTER TABLE products ADD COLUMN name_en TEXT;',
    'ALTER TABLE products ADD COLUMN category TEXT;',
    'ALTER TABLE products ADD COLUMN serving_label TEXT;',
    '-- Нижний регистр (ё → е) названия, бренда и английского названия: LIKE в SQLite не умеет кириллицу без учёта регистра.',
    "ALTER TABLE products ADD COLUMN name_search TEXT NOT NULL DEFAULT '';",
    'CREATE INDEX products_category_idx ON products (category) WHERE deleted_at IS NULL;',
    '',
  ];
  const byId = new Map();
  for (const p of PRODUCTS) productSql(p, byId, TS, lines);
  lines.push('');
  const keys = new Set();
  for (const r of RECIPES) {
    if (keys.has(r.key)) throw new Error(`Duplicate recipe ${r.key}`);
    keys.add(r.key);
    for (const [slug] of r.ingredients)
      if (!byId.has(slug)) throw new Error(`Unknown product ${slug} in recipe ${r.key}`);
    const id = `rcp_${r.key}`;
    const allergens = [
      ...new Set(r.ingredients.flatMap(([slug]) => byId.get(slug)[12]?.allergens ?? [])),
    ].sort();
    lines.push(
      `INSERT INTO recipes (id, user_id, title_ru, title_en, description, prep_time_min, difficulty, servings, cooked_yield_g, steps_json, substitutions_json, tags_json, allergens_json, image_media_id, status, version, created_at, updated_at) VALUES (` +
        [
          q(id),
          'NULL',
          q(r.title),
          'NULL',
          q(r.description),
          r.time,
          q(r.difficulty),
          r.servings,
          q(r.yield),
          json(r.steps),
          json(r.substitutions),
          json(computedRecipeTags(r, byId)),
          json(allergens),
          'NULL',
          q('published'),
          1,
          q(TS),
          q(TS),
        ].join(', ') +
        ');',
    );
    r.ingredients.forEach(([slug, grams, optional], i) => {
      lines.push(
        `INSERT INTO recipe_ingredients (id, recipe_id, product_id, name, grams, sort_order, optional) VALUES (${q(`${id}_i${i}`)}, ${q(id)}, ${q(`p_${slug}`)}, ${q(byId.get(slug)[1])}, ${grams}, ${i}, ${optional ? 1 : 0});`,
      );
    });
  }
  return lines.join('\n') + '\n';
}

const TS2 = '2026-12-03T00:00:00.000Z';
const MUSCLES = new Set([
  'chest',
  'back',
  'lats',
  'traps',
  'lower_back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'abs',
  'obliques',
  'glutes',
  'quadriceps',
  'hamstrings',
  'adductors',
  'calves',
]);

/** Второй выпуск каталога: новое оборудование, упражнения и связи альтернатив. */
export function buildTrainingExtraSql() {
  const lines = [
    '-- Сгенерировано scripts/generate-catalog.mjs из migrations/seed/exercises-extra.mjs. Не редактировать вручную.',
    '-- Второй выпуск каталога: пауэрлифтинг, тяжёлая атлетика и кроссфит, воркаут, бодибилдинг, кардио.',
    '',
  ];
  const known = new Set(EXERCISES.map((e) => e[0]));
  const equipment = new Set([
    'barbell',
    'dumbbell',
    'kettlebell',
    'ez_bar',
    'cable',
    'machine',
    'smith_machine',
    'bench',
    'pull_up_bar',
    'dip_bars',
    'resistance_band',
    'none',
    'treadmill',
    'bike',
    'rower',
    'jump_rope',
  ]);
  for (const [id, ru, en, cat] of EQUIPMENT_EXTRA) {
    equipment.add(id);
    lines.push(
      `INSERT INTO equipment (id, name_ru, name_en, category) VALUES (${q(id)}, ${q(ru)}, ${q(en)}, ${q(cat)});`,
    );
  }
  for (const e of EXERCISES_EXTRA) {
    if (known.has(e[0])) throw new Error(`Duplicate exercise ${e[0]}`);
    known.add(e[0]);
  }
  for (const e of EXERCISES_EXTRA) {
    for (const m of [e[3], ...e[4]])
      if (!MUSCLES.has(m)) throw new Error(`Unknown muscle ${m} in ${e[0]}`);
    for (const item of e[10])
      if (!equipment.has(item)) throw new Error(`Unknown equipment ${item} in ${e[0]}`);
    exerciseSql(e, TS2, lines);
  }
  const pairs = [
    ...EXERCISES_EXTRA.flatMap((e) => (e[14]?.alts ?? []).map((alt) => [e[0], alt])),
    ...EXTRA_ALTERNATIVES,
  ];
  for (const [from, alt] of pairs) {
    if (!known.has(from) || !known.has(alt))
      throw new Error(`Unknown alternative ${from} -> ${alt}`);
    lines.push(
      `INSERT OR IGNORE INTO exercise_alternatives (exercise_id, alternative_id) VALUES (${q(from)}, ${q(alt)});`,
    );
  }
  return lines.join('\n') + '\n';
}

/** Второй выпуск базовых продуктов: популярные продукты и готовые блюда. */
export function buildNutritionExtraSql() {
  const lines = [
    '-- Сгенерировано scripts/generate-catalog.mjs из migrations/seed/products-extra.mjs. Не редактировать вручную.',
    '-- Второй выпуск базовых продуктов: популярные продукты и готовые блюда (на 100 г, справочные значения).',
    '',
  ];
  const byId = new Map(PRODUCTS.map((p) => [p[0], p]));
  for (const p of PRODUCTS_EXTRA) productSql(p, byId, TS2, lines);
  return lines.join('\n') + '\n';
}

const OUTPUTS = [
  {
    file: 'migrations/d1/0008_exercise_catalog.sql',
    build: buildTrainingSql,
    summary: `${EXERCISES.length} exercises, ${PROGRAMS.length} programs`,
  },
  {
    file: 'migrations/d1/0015_exercise_catalog_2.sql',
    build: buildTrainingExtraSql,
    summary: `${EXERCISES_EXTRA.length} more exercises, ${EQUIPMENT_EXTRA.length} equipment`,
  },
  {
    file: 'migrations/d1/0009_nutrition_catalog.sql',
    build: buildNutritionSql,
    summary: `${PRODUCTS.length} products, ${RECIPES.length} recipes`,
  },
  {
    file: 'migrations/d1/0016_nutrition_catalog_2.sql',
    build: buildNutritionExtraSql,
    summary: `${PRODUCTS_EXTRA.length} more products`,
  },
];

const check = process.argv.includes('--check');
let failed = false;
for (const out of OUTPUTS) {
  const path = join(root, out.file);
  const sql = out.build();
  if (check) {
    let current = '';
    try {
      current = readFileSync(path, 'utf8');
    } catch {
      // нет файла
    }
    if (current !== sql) {
      console.error(`✗ ${out.file} устарел: запусти node scripts/generate-catalog.mjs`);
      failed = true;
    } else console.log(`catalog: ${out.summary} — up to date`);
  } else {
    writeFileSync(path, sql);
    console.log(`catalog: ${out.summary} -> ${out.file}`);
  }
}
if (failed) process.exit(1);
