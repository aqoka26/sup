import type { PromptOverrides } from './prompt-store';
import {
  availableEquipment,
  deviation,
  exerciseFits,
  shoppingList,
  sumMacros,
  type MacroValues,
} from '@volt/calculations';
import { contextBlock, MEAL_PLAN_GENERATOR, WORKOUT_PLAN_GENERATOR } from '@volt/prompts';
import {
  aiMealPlanSchema,
  aiProgramDraftSchema,
  type AiMealPlan,
  type AiProgramDraft,
} from '@volt/validation';
import { ApiError } from '../errors';
import type { CoachContext } from './context';
import type { GeminiClient, UsageMetadata } from './gemini';
import { generateStructured } from './structured';

const S = { type: 'STRING' };
const SN = { type: 'STRING', nullable: true };
const N = { type: 'NUMBER' };
const I = { type: 'INTEGER' };
const list = (items: Record<string, unknown>) => ({ type: 'ARRAY', items });
const obj = (properties: Record<string, unknown>) => ({
  type: 'OBJECT',
  properties,
  required: Object.keys(properties),
});

export const PROGRAM_RESPONSE_SCHEMA = obj({
  name: S,
  description: SN,
  goalType: {
    type: 'STRING',
    enum: [
      'muscle_gain',
      'fat_loss',
      'recomposition',
      'maintenance',
      'strength',
      'endurance',
      'general_health',
    ],
  },
  splitType: {
    type: 'STRING',
    enum: ['full_body', 'upper_lower', 'push_pull_legs', 'body_part', 'home', 'strength', 'custom'],
  },
  durationWeeks: I,
  level: { type: 'STRING', enum: ['beginner', 'intermediate', 'advanced'] },
  days: list(
    obj({
      name: S,
      exercises: list(
        obj({
          exerciseId: S,
          sets: I,
          repMin: I,
          repMax: I,
          targetRpe: { type: 'NUMBER', nullable: true },
          targetRir: { type: 'INTEGER', nullable: true },
          restSec: I,
          notes: SN,
        }),
      ),
    }),
  ),
  progressionRules: list(S),
  safetyNotes: list(S),
});

export interface CandidateExercise {
  id: string;
  name: string;
  muscle: string;
  pattern: string | null;
  difficulty: string;
  equipment: string[];
}

/** Упражнения каталога, доступные пользователю по месту и оборудованию (силовые и функциональные). */
export async function candidateExercises(
  db: D1Database,
  location: string | null,
  equipmentLabels: string[],
): Promise<CandidateExercise[]> {
  const [ex, eq] = await Promise.all([
    db
      .prepare(
        `SELECT id, name_ru, primary_muscle_id, movement_pattern, difficulty FROM exercises
         WHERE status = 'published' AND exercise_type IN ('strength', 'functional', 'plyometric') ORDER BY id`,
      )
      .all<{
        id: string;
        name_ru: string;
        primary_muscle_id: string;
        movement_pattern: string | null;
        difficulty: string;
      }>(),
    db
      .prepare('SELECT exercise_id, equipment_id FROM exercise_equipment')
      .all<{ exercise_id: string; equipment_id: string }>(),
  ]);
  const byEx = new Map<string, string[]>();
  for (const r of eq.results)
    byEx.set(r.exercise_id, [...(byEx.get(r.exercise_id) ?? []), r.equipment_id]);
  const avail = availableEquipment(location, equipmentLabels);
  return ex.results
    .map((r) => ({
      id: r.id,
      name: r.name_ru,
      muscle: r.primary_muscle_id,
      pattern: r.movement_pattern,
      difficulty: r.difficulty,
      equipment: (byEx.get(r.id) ?? []).filter((e) => e !== 'none'),
    }))
    .filter((e) => exerciseFits(e.equipment, avail));
}

/**
 * Проверка программы от модели: схема Zod, упражнения только из списка кандидатов
 * (неизвестные удаляются), повторы внутри дня убираются, пустые дни недопустимы.
 */
export function validateProgram(
  raw: unknown,
  allowed: Set<string>,
): { draft: AiProgramDraft; dropped: string[] } {
  const parsed = aiProgramDraftSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiError(
      'AI_UNAVAILABLE',
      'Программа от модели не прошла проверку, попробуй ещё раз',
    );
  const dropped: string[] = [];
  const days = parsed.data.days.map((d) => {
    const seen = new Set<string>();
    const exercises = d.exercises.filter((e) => {
      if (!allowed.has(e.exerciseId) || seen.has(e.exerciseId)) {
        dropped.push(e.exerciseId);
        return false;
      }
      seen.add(e.exerciseId);
      return true;
    });
    return { ...d, exercises };
  });
  if (days.some((d) => d.exercises.length === 0))
    throw new ApiError(
      'AI_UNAVAILABLE',
      'Модель предложила недоступные упражнения, попробуй ещё раз',
    );
  return { draft: { ...parsed.data, days }, dropped };
}

export async function generateProgram(opts: {
  client: GeminiClient;
  models: string[];
  prompts?: PromptOverrides;
  context: CoachContext;
  candidates: CandidateExercise[];
  request: { daysPerWeek?: number; sessionMin?: number; goalType?: string; wishes?: string };
}): Promise<{
  draft: AiProgramDraft;
  dropped: string[];
  usage: UsageMetadata | undefined;
  model: string;
}> {
  if (opts.candidates.length < 5)
    throw new ApiError(
      'VALIDATION_ERROR',
      'Для выбранного оборудования слишком мало упражнений — дополни анкету',
    );
  const days = opts.request.daysPerWeek ?? opts.context.training_days_per_week ?? 3;
  const minutes = opts.request.sessionMin ?? opts.context.session_duration_min ?? 60;
  const task = {
    days_per_week: days,
    session_minutes: minutes,
    goal: opts.request.goalType ?? opts.context.user_goal.type,
    wishes: opts.request.wishes ?? null,
    exercises: opts.candidates.map((c) => [
      c.id,
      c.name,
      c.muscle,
      c.pattern,
      c.difficulty,
      c.equipment.join('+'),
    ]),
    exercises_columns: ['id', 'name', 'primary_muscle', 'pattern', 'difficulty', 'equipment'],
  };
  const out = await generateStructured({
    client: opts.client,
    models: opts.models,
    system: `${opts.prompts?.WORKOUT_PLAN_GENERATOR ?? WORKOUT_PLAN_GENERATOR}\n\n${contextBlock(opts.context)}`,
    parts: [{ text: `Задание (данные):\n${JSON.stringify(task)}\nДней в программе: ${days}.` }],
    schema: PROGRAM_RESPONSE_SCHEMA,
    temperature: 0.4,
  });
  const { draft, dropped } = validateProgram(out.json, new Set(opts.candidates.map((c) => c.id)));
  return { draft, dropped, usage: out.usage, model: out.model };
}

// ── Меню ─────────────────────────────────────────────────────────────────────

const macroProps = { calories: N, proteinG: N, fatG: N, carbsG: N };
export const MEAL_PLAN_RESPONSE_SCHEMA = obj({
  days: list(
    obj({
      day: I,
      meals: list(
        obj({
          meal: { type: 'STRING', enum: ['breakfast', 'lunch', 'dinner', 'snack'] },
          name: S,
          ingredients: list(obj({ name: S, grams: N })),
          ...macroProps,
          substitutions: list(S),
        }),
      ),
    }),
  ),
  allergenWarnings: list(S),
  notes: SN,
});

export interface MealPlanResult {
  plan: AiMealPlan;
  /** Суммы по дням, посчитанные сервером из блюд, и отклонение от нормы. */
  dayTotals: (MacroValues & {
    day: number;
    calorieDeviation: number | null;
    proteinShare: number | null;
  })[];
  shoppingList: { name: string; grams: number }[];
  target: MacroValues | null;
  warnings: string[];
}

/**
 * Проверка меню: схема, аллергены пользователя в названиях ингредиентов (такое меню отклоняется),
 * суммы по дням считаются сервером. Отклонение калорий больше 10% не скрывается — показывается пользователю.
 */
export function validateMealPlan(
  raw: unknown,
  ctx: Pick<CoachContext, 'allergies' | 'target_macros'>,
): MealPlanResult {
  const parsed = aiMealPlanSchema.safeParse(raw);
  if (!parsed.success)
    throw new ApiError('AI_UNAVAILABLE', 'Меню от модели не прошло проверку, попробуй ещё раз');
  const plan = parsed.data;
  const allergens = ctx.allergies.map((a) => a.toLowerCase().trim()).filter((a) => a.length >= 3);
  for (const d of plan.days)
    for (const m of d.meals)
      for (const i of [m.name, ...m.ingredients.map((x) => x.name)]) {
        const low = i.toLowerCase();
        const hit = allergens.find((a) => low.includes(a.slice(0, Math.max(3, a.length - 2))));
        if (hit)
          throw new ApiError(
            'AI_UNAVAILABLE',
            `В меню попал аллерген «${hit}», попробуй сгенерировать ещё раз`,
          );
      }
  const t = ctx.target_macros;
  const target =
    t && t.calories !== null && t.protein_g !== null && t.fat_g !== null && t.carbs_g !== null
      ? { calories: t.calories, proteinG: t.protein_g, fatG: t.fat_g, carbsG: t.carbs_g }
      : null;
  const warnings: string[] = [];
  const dayTotals = plan.days.map((d) => {
    const sum = sumMacros(d.meals);
    const calorieDeviation = target
      ? Math.round(deviation(sum.calories, target.calories) * 1000) / 1000
      : null;
    const proteinShare =
      target && target.proteinG > 0
        ? Math.round((sum.proteinG / target.proteinG) * 100) / 100
        : null;
    if (calorieDeviation !== null && Math.abs(calorieDeviation) > 0.1)
      warnings.push(
        `День ${d.day}: калорийность отличается от нормы на ${Math.round(calorieDeviation * 100)}%`,
      );
    if (proteinShare !== null && proteinShare < 0.9)
      warnings.push(`День ${d.day}: белка меньше 90% нормы`);
    return { day: d.day, ...sum, calorieDeviation, proteinShare };
  });
  return {
    plan,
    dayTotals,
    shoppingList: shoppingList(plan.days.flatMap((d) => d.meals.flatMap((m) => m.ingredients))),
    target,
    warnings,
  };
}

export async function generateMealPlan(opts: {
  client: GeminiClient;
  models: string[];
  prompts?: PromptOverrides;
  context: CoachContext;
  request: { days: number; mealsPerDay?: number; wishes?: string };
}): Promise<MealPlanResult & { usage: UsageMetadata | undefined; model: string }> {
  const task = {
    days: opts.request.days,
    meals_per_day: opts.request.mealsPerDay ?? 4,
    daily_target: opts.context.target_macros,
    wishes: opts.request.wishes ?? null,
  };
  const out = await generateStructured({
    client: opts.client,
    models: opts.models,
    system: `${opts.prompts?.MEAL_PLAN_GENERATOR ?? MEAL_PLAN_GENERATOR}\n\n${contextBlock(opts.context)}`,
    parts: [{ text: `Задание (данные):\n${JSON.stringify(task)}` }],
    schema: MEAL_PLAN_RESPONSE_SCHEMA,
    temperature: 0.5,
    maxOutputTokens: 16384,
    timeoutMs: 90_000,
  });
  return { ...validateMealPlan(out.json, opts.context), usage: out.usage, model: out.model };
}

// ── Сохранение программы пользователя ────────────────────────────────────────

export async function saveProgram(
  db: D1Database,
  userId: string,
  draft: AiProgramDraft,
  location: string | null,
  now: Date,
): Promise<string> {
  const ids = [...new Set(draft.days.flatMap((d) => d.exercises.map((e) => e.exerciseId)))];
  const found = await db
    .prepare(
      `SELECT id FROM exercises WHERE status = 'published' AND id IN (${ids.map(() => '?').join(',')})`,
    )
    .bind(...ids)
    .all<{ id: string }>();
  if (found.results.length !== ids.length)
    throw new ApiError('VALIDATION_ERROR', 'В программе есть упражнения, которых нет в каталоге');
  const ts = now.toISOString();
  const programId = crypto.randomUUID();
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO workout_programs (id, user_id, name, description, split_type, goal_type, duration_weeks, source,
           is_active, level, locations_json, days_per_week, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ai_generated', 0, ?, ?, ?, ?, ?)`,
      )
      .bind(
        programId,
        userId,
        draft.name,
        [
          draft.description,
          ...draft.progressionRules.map((r) => `• ${r}`),
          ...draft.safetyNotes.map((r) => `⚠ ${r}`),
        ]
          .filter(Boolean)
          .join('\n')
          .slice(0, 4000),
        draft.splitType,
        draft.goalType,
        draft.durationWeeks,
        draft.level,
        JSON.stringify(location && location !== 'mixed' ? [location] : []),
        draft.days.length,
        ts,
        ts,
      ),
  ];
  draft.days.forEach((d, di) => {
    const dayId = crypto.randomUUID();
    stmts.push(
      db
        .prepare('INSERT INTO program_days (id, program_id, day_index, name) VALUES (?, ?, ?, ?)')
        .bind(dayId, programId, di, d.name),
    );
    d.exercises.forEach((e, ei) =>
      stmts.push(
        db
          .prepare(
            `INSERT INTO program_exercises (id, program_day_id, exercise_id, sort_order, working_sets, rep_min, rep_max,
               target_rpe, target_rir, rest_sec, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(),
            dayId,
            e.exerciseId,
            ei,
            e.sets,
            e.repMin,
            e.repMax,
            e.targetRpe,
            e.targetRir,
            e.restSec,
            e.notes,
          ),
      ),
    );
  });
  await db.batch(stmts);
  return programId;
}

/** Программы пользователя в формате каталога (приложение показывает их рядом со встроенными). */
export async function listUserPrograms(db: D1Database, userId: string) {
  const [programs, days, exercises] = await Promise.all([
    db
      .prepare(
        `SELECT id, name, description, split_type, goal_type, duration_weeks, level, locations_json, days_per_week, updated_at
         FROM workout_programs WHERE user_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC`,
      )
      .bind(userId)
      .all<{
        id: string;
        name: string;
        description: string | null;
        split_type: string;
        goal_type: string | null;
        duration_weeks: number | null;
        level: string | null;
        locations_json: string;
        days_per_week: number | null;
        updated_at: string;
      }>(),
    db
      .prepare(
        `SELECT d.id, d.program_id, d.day_index, d.name FROM program_days d JOIN workout_programs p ON p.id = d.program_id
         WHERE p.user_id = ? AND p.deleted_at IS NULL ORDER BY d.day_index`,
      )
      .bind(userId)
      .all<{ id: string; program_id: string; day_index: number; name: string }>(),
    db
      .prepare(
        `SELECT e.id, e.program_day_id, e.exercise_id, e.sort_order, e.working_sets, e.rep_min, e.rep_max, e.rest_sec,
                e.target_rpe, e.notes
         FROM program_exercises e JOIN program_days d ON d.id = e.program_day_id
         JOIN workout_programs p ON p.id = d.program_id
         WHERE p.user_id = ? AND p.deleted_at IS NULL AND e.exercise_id IS NOT NULL ORDER BY e.sort_order`,
      )
      .bind(userId)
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
  return programs.results.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    splitType: p.split_type,
    goalType: p.goal_type,
    durationWeeks: p.duration_weeks,
    level: p.level,
    locations: JSON.parse(p.locations_json) as string[],
    daysPerWeek: p.days_per_week ?? 0,
    owner: 'user' as const,
    updatedAt: p.updated_at,
    days: days.results
      .filter((d) => d.program_id === p.id)
      .map((d) => ({
        id: d.id,
        dayIndex: d.day_index,
        name: d.name,
        exercises: exercises.results
          .filter((e) => e.program_day_id === d.id)
          .map((e) => ({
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
      })),
  }));
}
