import { Hono } from 'hono';
import type {
  CatalogExercise,
  CatalogProgram,
  EquipmentRef,
  MuscleGroupRef,
  NutritionCatalog,
  ProgramDay,
  TrainingCatalog,
} from '@volt/types';
import type { AppEnv } from '../env';
import { requireAuth } from '../middleware/auth';
import { byUser, rateLimit } from '../middleware/rate-limit';
import { loadNutritionCatalog, nutritionCatalogVersion } from '../repositories/products';

interface ExerciseRow {
  id: string;
  name_ru: string;
  name_en: string;
  description_ru: string | null;
  primary_muscle_id: string;
  exercise_type: CatalogExercise['exerciseType'];
  load_type: CatalogExercise['loadType'];
  bodyweight_factor: number | null;
  difficulty: CatalogExercise['difficulty'];
  movement_pattern: string | null;
  body_position: string | null;
  unilateral: number;
  locations_json: string;
  technique_json: string;
  breathing_ru: string | null;
  common_mistakes_json: string;
  precautions_json: string;
  updated_at: string;
}

function parseArray<T>(json: string): T[] {
  try {
    const v: unknown = JSON.parse(json);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function groupBy<T>(rows: readonly T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
  return m;
}

/** Версия каталога: число и время последнего изменения упражнений и встроенных программ. */
async function catalogVersion(db: D1Database): Promise<string> {
  const row = await db
    .prepare(
      `SELECT (SELECT count(*) FROM exercises WHERE status = 'published') AS ex,
              (SELECT coalesce(max(updated_at), '') FROM exercises) AS ex_at,
              (SELECT count(*) FROM workout_programs WHERE user_id IS NULL AND deleted_at IS NULL) AS pr,
              (SELECT coalesce(max(updated_at), '') FROM workout_programs WHERE user_id IS NULL) AS pr_at`,
    )
    .first<{ ex: number; ex_at: string; pr: number; pr_at: string }>();
  return `${row?.ex ?? 0}.${row?.ex_at ?? ''}.${row?.pr ?? 0}.${row?.pr_at ?? ''}`;
}

export async function loadCatalog(db: D1Database): Promise<TrainingCatalog> {
  const [
    version,
    muscles,
    equipment,
    exercises,
    exMuscles,
    exEquipment,
    alts,
    programs,
    days,
    progEx,
  ] = await Promise.all([
    catalogVersion(db),
    db
      .prepare(
        'SELECT id, parent_id, name_ru, name_en, body_view FROM muscle_groups ORDER BY sort_order',
      )
      .all<{
        id: string;
        parent_id: string | null;
        name_ru: string;
        name_en: string;
        body_view: MuscleGroupRef['bodyView'];
      }>(),
    db
      .prepare('SELECT id, name_ru, name_en, category FROM equipment ORDER BY name_ru')
      .all<{ id: string; name_ru: string; name_en: string; category: string }>(),
    db
      .prepare(`SELECT * FROM exercises WHERE status = 'published' ORDER BY name_ru`)
      .all<ExerciseRow>(),
    db
      .prepare(`SELECT exercise_id, muscle_group_id FROM exercise_muscles WHERE role = 'secondary'`)
      .all<{ exercise_id: string; muscle_group_id: string }>(),
    db
      .prepare('SELECT exercise_id, equipment_id FROM exercise_equipment')
      .all<{ exercise_id: string; equipment_id: string }>(),
    db
      .prepare('SELECT exercise_id, alternative_id FROM exercise_alternatives')
      .all<{ exercise_id: string; alternative_id: string }>(),
    db
      .prepare(
        `SELECT id, name, description, split_type, goal_type, duration_weeks, level, locations_json, days_per_week
           FROM workout_programs WHERE user_id IS NULL AND deleted_at IS NULL ORDER BY name`,
      )
      .all<{
        id: string;
        name: string;
        description: string | null;
        split_type: string;
        goal_type: CatalogProgram['goalType'];
        duration_weeks: number | null;
        level: CatalogProgram['level'];
        locations_json: string;
        days_per_week: number | null;
      }>(),
    db
      .prepare(
        `SELECT d.id, d.program_id, d.day_index, d.name FROM program_days d
           JOIN workout_programs p ON p.id = d.program_id WHERE p.user_id IS NULL ORDER BY d.day_index`,
      )
      .all<{ id: string; program_id: string; day_index: number; name: string }>(),
    db
      .prepare(
        `SELECT e.* FROM program_exercises e JOIN program_days d ON d.id = e.program_day_id
           JOIN workout_programs p ON p.id = d.program_id
           WHERE p.user_id IS NULL AND e.exercise_id IS NOT NULL ORDER BY e.sort_order`,
      )
      .all<{
        id: string;
        program_day_id: string;
        exercise_id: string;
        sort_order: number;
        working_sets: number;
        rep_min: number;
        rep_max: number;
        rest_sec: number | null;
        target_rpe: number | null;
        notes: string | null;
      }>(),
  ]);

  const secondary = groupBy(exMuscles.results, (r) => r.exercise_id);
  const eq = groupBy(exEquipment.results, (r) => r.exercise_id);
  const altBy = groupBy(alts.results, (r) => r.exercise_id);
  const daysBy = groupBy(days.results, (r) => r.program_id);
  const exByDay = groupBy(progEx.results, (r) => r.program_day_id);

  return {
    version,
    muscleGroups: muscles.results.map((m) => ({
      id: m.id,
      parentId: m.parent_id,
      nameRu: m.name_ru,
      nameEn: m.name_en,
      bodyView: m.body_view,
    })),
    equipment: equipment.results.map((e): EquipmentRef => ({
      id: e.id,
      nameRu: e.name_ru,
      nameEn: e.name_en,
      category: e.category,
    })),
    exercises: exercises.results.map((r): CatalogExercise => {
      const technique = (() => {
        try {
          return JSON.parse(r.technique_json) as { steps?: unknown; tracking?: unknown };
        } catch {
          return {};
        }
      })();
      return {
        id: r.id,
        nameRu: r.name_ru,
        nameEn: r.name_en,
        descriptionRu: r.description_ru,
        primaryMuscleId: r.primary_muscle_id,
        secondaryMuscleIds: (secondary.get(r.id) ?? []).map((m) => m.muscle_group_id),
        exerciseType: r.exercise_type,
        loadType: r.load_type,
        bodyweightFactor: r.bodyweight_factor,
        difficulty: r.difficulty,
        movementPattern: r.movement_pattern,
        bodyPosition: r.body_position,
        unilateral: r.unilateral === 1,
        locations: parseArray(r.locations_json),
        equipmentIds: (eq.get(r.id) ?? []).map((e) => e.equipment_id),
        steps: Array.isArray(technique.steps) ? technique.steps.map(String) : [],
        tracking:
          technique.tracking === 'time' || technique.tracking === 'cardio'
            ? technique.tracking
            : 'reps',
        breathingRu: r.breathing_ru,
        commonMistakes: parseArray(r.common_mistakes_json),
        precautions: parseArray(r.precautions_json),
        alternativeIds: (altBy.get(r.id) ?? []).map((a) => a.alternative_id),
        updatedAt: r.updated_at,
      };
    }),
    programs: programs.results.map((p): CatalogProgram => {
      const pDays = (daysBy.get(p.id) ?? []).map((d): ProgramDay => ({
        id: d.id,
        dayIndex: d.day_index,
        name: d.name,
        exercises: (exByDay.get(d.id) ?? []).map((e) => ({
          id: e.id,
          exerciseId: e.exercise_id,
          sortOrder: e.sort_order,
          workingSets: e.working_sets,
          repMin: e.rep_min,
          repMax: e.rep_max,
          restSec: e.rest_sec,
          targetRpe: e.target_rpe,
          notes: e.notes,
        })),
      }));
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        splitType: p.split_type,
        goalType: p.goal_type,
        durationWeeks: p.duration_weeks,
        level: p.level,
        locations: parseArray(p.locations_json),
        daysPerWeek: p.days_per_week ?? pDays.length,
        days: pDays,
      };
    }),
  };
}

const CACHE_KEY = 'catalog:training:v1';
const NUTRITION_CACHE_KEY = 'catalog:nutrition:v1';
const CACHE_TTL_SEC = 3600;

export const catalogRoutes = new Hono<AppEnv>()
  .use('*', requireAuth)
  /**
   * Весь каталог тренировок одним ответом (~100 КБ): приложение кэширует его в SQLite
   * и работает офлайн. If-None-Match с версией каталога → 304.
   */
  .get('/training', rateLimit('catalog', 60, 3600, byUser), async (c) => {
    const version = await catalogVersion(c.env.DB);
    const etag = `"${version}"`;
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, max-age=0, must-revalidate');
    if (c.req.header('If-None-Match') === etag) return c.body(null, 304);
    const cached = await c.env.CACHE.get<TrainingCatalog>(CACHE_KEY, 'json');
    if (cached && cached.version === version) return c.json(cached);
    const catalog = await loadCatalog(c.env.DB);
    await c.env.CACHE.put(CACHE_KEY, JSON.stringify(catalog), { expirationTtl: CACHE_TTL_SEC });
    return c.json(catalog);
  })
  /** Базовые продукты, рецепты и приёмы пищи одним ответом; If-None-Match → 304. */
  .get('/nutrition', rateLimit('catalog-nutrition', 60, 3600, byUser), async (c) => {
    const version = await nutritionCatalogVersion(c.env.DB);
    const etag = `"${version}"`;
    c.header('ETag', etag);
    c.header('Cache-Control', 'private, max-age=0, must-revalidate');
    if (c.req.header('If-None-Match') === etag) return c.body(null, 304);
    const cached = await c.env.CACHE.get<NutritionCatalog>(NUTRITION_CACHE_KEY, 'json');
    if (cached && cached.version === version) return c.json(cached);
    const catalog = await loadNutritionCatalog(c.env.DB);
    await c.env.CACHE.put(NUTRITION_CACHE_KEY, JSON.stringify(catalog), {
      expirationTtl: CACHE_TTL_SEC,
    });
    return c.json(catalog);
  });
