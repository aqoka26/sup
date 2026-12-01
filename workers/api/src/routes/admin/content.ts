import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../../env';
import { ApiError } from '../../errors';
import { audit, requireMfa, requireMinRole } from '../../middleware/admin';
import { parseJson, parseQuery } from '../../validation/validate';

const text = (max: number) => z.string().trim().min(1).max(max);
const list = (max: number, len: number) => z.array(z.string().trim().min(1).max(len)).max(max);
/**
 * LIKE-шаблоны: SQLite lower() не понимает кириллицу, поэтому ищем по строке как есть,
 * в нижнем регистре и с заглавной буквы.
 */
const likesOf = (q: string | undefined): [string | null, string | null, string | null] => {
  if (!q) return [null, null, null];
  const esc = (s: string) => `%${s.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const low = q.toLowerCase();
  return [esc(q), esc(low), esc(low.charAt(0).toUpperCase() + low.slice(1))];
};

const exerciseSchema = z.object({
  nameRu: text(120),
  nameEn: text(120),
  descriptionRu: z.string().trim().max(2000).nullable(),
  descriptionEn: z.string().trim().max(2000).nullable(),
  primaryMuscleId: text(40),
  secondaryMuscleIds: list(8, 40),
  equipmentIds: list(8, 40),
  exerciseType: z.enum([
    'strength',
    'cardio',
    'mobility',
    'stretching',
    'plyometric',
    'functional',
  ]),
  loadType: z.enum(['external', 'bodyweight', 'bodyweight_plus', 'assisted', 'machine']),
  bodyweightFactor: z.number().min(0).max(1.5).nullable(),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
  movementPattern: z
    .enum([
      'push',
      'pull',
      'squat',
      'hinge',
      'lunge',
      'carry',
      'rotation',
      'isolation',
      'locomotion',
      'other',
    ])
    .nullable(),
  bodyPosition: z.enum(['standing', 'seated', 'lying', 'kneeling', 'hanging', 'other']).nullable(),
  unilateral: z.boolean(),
  locations: z
    .array(z.enum(['home', 'gym', 'outdoor']))
    .min(1)
    .max(3),
  steps: list(12, 300),
  tracking: z.enum(['reps', 'time', 'cardio']),
  breathingRu: z.string().trim().max(500).nullable(),
  commonMistakes: list(10, 200),
  precautions: list(10, 300),
});
type ExerciseInput = z.infer<typeof exerciseSchema>;

interface ExerciseRow {
  id: string;
  slug: string;
  name_ru: string;
  name_en: string;
  description_ru: string | null;
  description_en: string | null;
  primary_muscle_id: string;
  exercise_type: string;
  load_type: string;
  bodyweight_factor: number | null;
  difficulty: string;
  movement_pattern: string | null;
  body_position: string | null;
  unilateral: number;
  locations_json: string;
  technique_json: string;
  breathing_ru: string | null;
  common_mistakes_json: string;
  precautions_json: string;
  status: string;
  version: number;
  updated_at: string;
}

const parse = <T>(s: string, fallback: T): T => {
  try {
    return JSON.parse(s) as T;
  } catch {
    return fallback;
  }
};

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'exercise';

/** Проверка ссылок на мышцы и оборудование: только существующие справочные значения. */
async function checkRefs(db: D1Database, e: ExerciseInput) {
  const muscles = [e.primaryMuscleId, ...e.secondaryMuscleIds];
  const [m, eq] = await Promise.all([
    db
      .prepare(`SELECT id FROM muscle_groups WHERE id IN (${muscles.map(() => '?').join(',')})`)
      .bind(...muscles)
      .all<{ id: string }>(),
    e.equipmentIds.length
      ? db
          .prepare(
            `SELECT id FROM equipment WHERE id IN (${e.equipmentIds.map(() => '?').join(',')})`,
          )
          .bind(...e.equipmentIds)
          .all<{ id: string }>()
      : Promise.resolve({ results: [] as { id: string }[] }),
  ]);
  const ms = new Set(m.results.map((x) => x.id));
  const es = new Set(eq.results.map((x) => x.id));
  const bad = [...muscles.filter((x) => !ms.has(x)), ...e.equipmentIds.filter((x) => !es.has(x))];
  if (bad.length) throw new ApiError('VALIDATION_ERROR', `Неизвестные значения: ${bad.join(', ')}`);
}

function exerciseStatements(db: D1Database, id: string, e: ExerciseInput) {
  const secondary = [...new Set(e.secondaryMuscleIds.filter((m) => m !== e.primaryMuscleId))];
  return [
    db.prepare('DELETE FROM exercise_muscles WHERE exercise_id = ?').bind(id),
    db.prepare('DELETE FROM exercise_equipment WHERE exercise_id = ?').bind(id),
    db
      .prepare(
        `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (?, ?, 'primary', 1)`,
      )
      .bind(id, e.primaryMuscleId),
    ...secondary.map((m) =>
      db
        .prepare(
          `INSERT INTO exercise_muscles (exercise_id, muscle_group_id, role, load_factor) VALUES (?, ?, 'secondary', 0.5)`,
        )
        .bind(id, m),
    ),
    ...[...new Set(e.equipmentIds)].map((q) =>
      db
        .prepare('INSERT INTO exercise_equipment (exercise_id, equipment_id) VALUES (?, ?)')
        .bind(id, q),
    ),
  ];
}

const exerciseValues = (e: ExerciseInput) => [
  e.nameRu,
  e.nameEn,
  e.descriptionRu,
  e.descriptionEn,
  e.primaryMuscleId,
  e.exerciseType,
  e.loadType,
  e.bodyweightFactor,
  e.difficulty,
  e.movementPattern,
  e.bodyPosition,
  e.unilateral ? 1 : 0,
  JSON.stringify(e.locations),
  JSON.stringify({ steps: e.steps, tracking: e.tracking }),
  e.breathingRu,
  JSON.stringify(e.commonMistakes),
  JSON.stringify(e.precautions),
];

/** Каталоги упражнений и питания. Изменения меняют версию каталога — приложения подтянут их сами. */
export const adminContentRoutes = new Hono<AppEnv>()
  .use('*', requireMfa, requireMinRole('moderator'))
  .get('/reference', async (c) => {
    const [muscles, equipment] = await Promise.all([
      c.env.DB.prepare(
        'SELECT id, name_ru, body_view FROM muscle_groups ORDER BY sort_order',
      ).all(),
      c.env.DB.prepare('SELECT id, name_ru, category FROM equipment ORDER BY name_ru').all(),
    ]);
    return c.json({ muscles: muscles.results, equipment: equipment.results });
  })
  .get('/exercises', async (c) => {
    const q = parseQuery(
      c,
      z.object({
        q: z.string().trim().max(120).optional(),
        status: z.enum(['draft', 'published', 'archived']).optional(),
      }),
    );
    const [l1, l2, l3] = likesOf(q.q);
    const { results } = await c.env.DB.prepare(
      `SELECT id, name_ru, name_en, primary_muscle_id, difficulty, status, updated_at,
         (description_en IS NOT NULL AND description_en <> '') AS translated,
         (SELECT count(*) FROM exercise_media m WHERE m.exercise_id = e.id) AS media
       FROM exercises e
       WHERE (? IS NULL OR name_ru LIKE ? ESCAPE '\\' OR name_ru LIKE ? ESCAPE '\\'
              OR name_ru LIKE ? ESCAPE '\\' OR lower(name_en) LIKE ? ESCAPE '\\')
         AND (? IS NULL OR status = ?)
       ORDER BY name_ru LIMIT 300`,
    )
      .bind(l1, l1, l2, l3, l2, q.status ?? null, q.status ?? null)
      .all();
    return c.json({ items: results });
  })
  .get('/exercises/:id', async (c) => {
    const id = c.req.param('id');
    const r = await c.env.DB.prepare('SELECT * FROM exercises WHERE id = ?')
      .bind(id)
      .first<ExerciseRow>();
    if (!r) throw new ApiError('NOT_FOUND');
    const [muscles, equipment, media] = await Promise.all([
      c.env.DB.prepare('SELECT muscle_group_id, role FROM exercise_muscles WHERE exercise_id = ?')
        .bind(id)
        .all<{ muscle_group_id: string; role: string }>(),
      c.env.DB.prepare('SELECT equipment_id FROM exercise_equipment WHERE exercise_id = ?')
        .bind(id)
        .all<{ equipment_id: string }>(),
      c.env.DB.prepare('SELECT * FROM exercise_media WHERE exercise_id = ? ORDER BY sort_order')
        .bind(id)
        .all(),
    ]);
    const technique = parse<{ steps?: string[]; tracking?: string }>(r.technique_json, {});
    return c.json({
      id: r.id,
      slug: r.slug,
      status: r.status,
      version: r.version,
      updatedAt: r.updated_at,
      nameRu: r.name_ru,
      nameEn: r.name_en,
      descriptionRu: r.description_ru,
      descriptionEn: r.description_en,
      primaryMuscleId: r.primary_muscle_id,
      secondaryMuscleIds: muscles.results
        .filter((m) => m.role === 'secondary')
        .map((m) => m.muscle_group_id),
      equipmentIds: equipment.results.map((e) => e.equipment_id),
      exerciseType: r.exercise_type,
      loadType: r.load_type,
      bodyweightFactor: r.bodyweight_factor,
      difficulty: r.difficulty,
      movementPattern: r.movement_pattern,
      bodyPosition: r.body_position,
      unilateral: r.unilateral === 1,
      locations: parse<string[]>(r.locations_json, []),
      steps: technique.steps ?? [],
      tracking: technique.tracking ?? 'reps',
      breathingRu: r.breathing_ru,
      commonMistakes: parse<string[]>(r.common_mistakes_json, []),
      precautions: parse<string[]>(r.precautions_json, []),
      media: media.results,
    });
  })
  /** Новое упражнение создаётся черновиком: в приложениях появится после публикации. */
  .post('/exercises', async (c) => {
    const e = await parseJson(c, exerciseSchema);
    await checkRefs(c.env.DB, e);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const slug = `${slugify(e.nameEn)}-${id.slice(0, 6)}`;
    await c.env.DB.batch([
      c.env.DB.prepare(
        `INSERT INTO exercises (id, slug, name_ru, name_en, description_ru, description_en, primary_muscle_id,
           exercise_type, load_type, bodyweight_factor, difficulty, movement_pattern, body_position, unilateral,
           locations_json, technique_json, breathing_ru, common_mistakes_json, precautions_json, status, version,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', 1, ?, ?)`,
      ).bind(id, slug, ...exerciseValues(e), now, now),
      ...exerciseStatements(c.env.DB, id, e),
    ]);
    await audit(c, 'exercise.create', { type: 'exercise', id }, { name: e.nameRu });
    return c.json({ id, status: 'draft' }, 201);
  })
  /** Правка с проверкой версии: если кто-то сохранил раньше — конфликт, а не перезапись. */
  .put('/exercises/:id', async (c) => {
    const id = c.req.param('id');
    const body = await parseJson(c, exerciseSchema.extend({ version: z.number().int().min(1) }));
    await checkRefs(c.env.DB, body);
    const now = new Date().toISOString();
    const res = await c.env.DB.batch([
      c.env.DB.prepare(
        `UPDATE exercises SET name_ru = ?, name_en = ?, description_ru = ?, description_en = ?, primary_muscle_id = ?,
           exercise_type = ?, load_type = ?, bodyweight_factor = ?, difficulty = ?, movement_pattern = ?,
           body_position = ?, unilateral = ?, locations_json = ?, technique_json = ?, breathing_ru = ?,
           common_mistakes_json = ?, precautions_json = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND version = ?`,
      ).bind(...exerciseValues(body), now, id, body.version),
    ]);
    if (!res[0]!.meta.changes) {
      const exists = await c.env.DB.prepare('SELECT version FROM exercises WHERE id = ?')
        .bind(id)
        .first();
      throw new ApiError(exists ? 'VERSION_CONFLICT' : 'NOT_FOUND');
    }
    await c.env.DB.batch(exerciseStatements(c.env.DB, id, body));
    await audit(c, 'exercise.update', { type: 'exercise', id });
    return c.json({ id, version: body.version + 1 });
  })
  .post('/exercises/:id/status', async (c) => {
    const id = c.req.param('id');
    const { status } = await parseJson(
      c,
      z.object({ status: z.enum(['draft', 'published', 'archived']) }),
    );
    const r = await c.env.DB.prepare(
      `SELECT json_array_length(technique_json, '$.steps') AS steps_ok FROM exercises WHERE id = ?`,
    )
      .bind(id)
      .first<{ steps_ok: number | null }>();
    if (!r) throw new ApiError('NOT_FOUND');
    if (status === 'published' && !r.steps_ok)
      throw new ApiError('VALIDATION_ERROR', 'Перед публикацией добавь шаги техники');
    await c.env.DB.prepare(
      'UPDATE exercises SET status = ?, version = version + 1, updated_at = ? WHERE id = ?',
    )
      .bind(status, new Date().toISOString(), id)
      .run();
    await audit(c, `exercise.${status}`, { type: 'exercise', id });
    return c.json({ id, status });
  })
  /**
   * Медиа упражнения: только файлы с указанной лицензией (своя съёмка или открытая лицензия).
   * Загрузка самого файла — через /media; здесь — привязка с лицензией и авторством.
   */
  .post('/exercises/:id/media', async (c) => {
    const id = c.req.param('id');
    const body = await parseJson(
      c,
      z.object({
        mediaFileId: text(64),
        kind: z.enum(['image', 'video', 'animation']),
        license: text(60),
        attribution: z.string().trim().max(300).nullable(),
      }),
    );
    if (!(await c.env.DB.prepare('SELECT 1 AS x FROM exercises WHERE id = ?').bind(id).first()))
      throw new ApiError('NOT_FOUND');
    const mid = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO exercise_media (id, exercise_id, media_file_id, kind, license, attribution, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, (SELECT coalesce(max(sort_order), -1) + 1 FROM exercise_media WHERE exercise_id = ?), ?)`,
    )
      .bind(
        mid,
        id,
        body.mediaFileId,
        body.kind,
        body.license,
        body.attribution,
        id,
        new Date().toISOString(),
      )
      .run();
    await c.env.DB.prepare('UPDATE exercises SET updated_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), id)
      .run();
    await audit(c, 'exercise.media_add', { type: 'exercise', id }, { license: body.license });
    return c.json({ id: mid }, 201);
  })
  .delete('/exercises/:id/media/:mediaId', async (c) => {
    const res = await c.env.DB.prepare(
      'DELETE FROM exercise_media WHERE id = ? AND exercise_id = ?',
    )
      .bind(c.req.param('mediaId'), c.req.param('id'))
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    await audit(c, 'exercise.media_remove', { type: 'exercise', id: c.req.param('id') });
    return c.body(null, 204);
  })

  // ── Продукты ───────────────────────────────────────────────────────────────
  .get('/products', async (c) => {
    const q = parseQuery(
      c,
      z.object({
        q: z.string().trim().max(120).optional(),
        source: z.enum(['catalog', 'open_food_facts', 'admin']).optional(),
        moderation: z.enum(['pending', 'approved', 'rejected']).optional(),
      }),
    );
    const [l1, l2, l3] = likesOf(q.q);
    const { results } = await c.env.DB.prepare(
      `SELECT p.id, p.name, p.brand, p.source, p.source_license, p.base_unit, p.moderation_status, p.updated_at,
         n.calories, n.protein_g, n.fat_g, n.carbs_g
       FROM products p LEFT JOIN product_nutrition n ON n.product_id = p.id
       WHERE p.deleted_at IS NULL AND p.source <> 'user'
         AND (? IS NULL OR p.name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\'
              OR coalesce(p.brand, '') LIKE ? ESCAPE '\\')
         AND (? IS NULL OR p.source = ?) AND (? IS NULL OR p.moderation_status = ?)
       ORDER BY p.name LIMIT 300`,
    )
      .bind(
        l1,
        l1,
        l2,
        l3,
        l1,
        q.source ?? null,
        q.source ?? null,
        q.moderation ?? null,
        q.moderation ?? null,
      )
      .all<Record<string, number | string | null>>();
    return c.json({ items: results.map((r) => ({ ...r, check: nutritionCheck(r) })) });
  })
  /** Правка пищевой ценности на 100 г/мл. Неизвестное — null, не ноль. */
  .patch('/products/:id', async (c) => {
    const id = c.req.param('id');
    const nn = (max: number) => z.number().min(0).max(max).nullable();
    const body = await parseJson(
      c,
      z.object({
        name: text(200).optional(),
        brand: z.string().trim().max(120).nullable().optional(),
        moderationStatus: z.enum(['pending', 'approved', 'rejected']).optional(),
        nutrition: z
          .object({ calories: nn(950), protein_g: nn(100), fat_g: nn(100), carbs_g: nn(100) })
          .optional(),
      }),
    );
    const p = await c.env.DB.prepare(
      `SELECT source FROM products WHERE id = ? AND deleted_at IS NULL`,
    )
      .bind(id)
      .first<{ source: string }>();
    if (!p || p.source === 'user') throw new ApiError('NOT_FOUND');
    const now = new Date().toISOString();
    const stmts = [
      c.env.DB.prepare(
        `UPDATE products SET name = coalesce(?, name), brand = CASE WHEN ? THEN ? ELSE brand END,
           moderation_status = coalesce(?, moderation_status), updated_at = ? WHERE id = ?`,
      ).bind(
        body.name ?? null,
        body.brand !== undefined ? 1 : 0,
        body.brand ?? null,
        body.moderationStatus ?? null,
        now,
        id,
      ),
    ];
    if (body.nutrition) {
      const n = body.nutrition;
      stmts.push(
        c.env.DB.prepare(
          `INSERT INTO product_nutrition (product_id, calories, protein_g, fat_g, carbs_g) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (product_id) DO UPDATE SET calories = excluded.calories, protein_g = excluded.protein_g,
             fat_g = excluded.fat_g, carbs_g = excluded.carbs_g`,
        ).bind(id, n.calories, n.protein_g, n.fat_g, n.carbs_g),
      );
    }
    await c.env.DB.batch(stmts);
    await audit(
      c,
      'product.update',
      { type: 'product', id },
      {
        moderation: body.moderationStatus ?? null,
        nutrition: body.nutrition ? true : false,
      },
    );
    return c.json({ id, check: body.nutrition ? nutritionCheck(body.nutrition) : null });
  })

  // ── Рецепты каталога ───────────────────────────────────────────────────────
  .get('/recipes', async (c) => {
    const q = parseQuery(c, z.object({ q: z.string().trim().max(120).optional() }));
    const [l1, l2, l3] = likesOf(q.q);
    const { results } = await c.env.DB.prepare(
      `SELECT id, title_ru, title_en, difficulty, prep_time_min, servings, status, updated_at FROM recipes
       WHERE user_id IS NULL AND deleted_at IS NULL AND (? IS NULL OR title_ru LIKE ? ESCAPE '\\' OR title_ru LIKE ? ESCAPE '\\' OR title_ru LIKE ? ESCAPE '\\')
       ORDER BY title_ru LIMIT 300`,
    )
      .bind(l1, l1, l2, l3)
      .all();
    return c.json({ items: results });
  })
  .post('/recipes/:id/status', async (c) => {
    const { status } = await parseJson(
      c,
      z.object({ status: z.enum(['draft', 'published', 'archived']) }),
    );
    const res = await c.env.DB.prepare(
      'UPDATE recipes SET status = ?, updated_at = ? WHERE id = ? AND user_id IS NULL AND deleted_at IS NULL',
    )
      .bind(status, new Date().toISOString(), c.req.param('id'))
      .run();
    if (!res.meta.changes) throw new ApiError('NOT_FOUND');
    await audit(c, `recipe.${status}`, { type: 'recipe', id: c.req.param('id') });
    return c.json({ id: c.req.param('id'), status });
  });

/**
 * Проверка пищевой ценности на 100 г: калории ≈ 4·Б + 4·У + 9·Ж (±20% или ±15 ккал),
 * сумма БЖУ не больше 100 г. Возвращает список замечаний (пустой — всё согласовано).
 */
export function nutritionCheck(n: {
  calories?: unknown;
  protein_g?: unknown;
  fat_g?: unknown;
  carbs_g?: unknown;
}): string[] {
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const [k, p, f, cb] = [num(n.calories), num(n.protein_g), num(n.fat_g), num(n.carbs_g)];
  const issues: string[] = [];
  if (k === null) issues.push('Калорийность неизвестна');
  if (p === null || f === null || cb === null) issues.push('БЖУ заполнены не полностью');
  if (p !== null && f !== null && cb !== null) {
    if (p + f + cb > 100.5) issues.push('Сумма БЖУ больше 100 г');
    if (k !== null) {
      const calc = 4 * p + 4 * cb + 9 * f;
      if (Math.abs(calc - k) > Math.max(15, k * 0.2))
        issues.push(`Калории не сходятся с БЖУ: указано ${k}, по БЖУ ≈ ${Math.round(calc)}`);
    }
  }
  return issues;
}
