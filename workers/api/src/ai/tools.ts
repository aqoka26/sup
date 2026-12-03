import { addDays, muscleLoad, round, type MuscleSet } from '@volt/calculations';
import {
  aiFoodEntryProposalSchema,
  aiGoalUpdateProposalSchema,
  aiMemoryEntrySchema,
  aiPlannedEventProposalSchema,
  PLANNED_EVENT_KINDS,
  type AiProposalType,
} from '@volt/validation';
import { searchProducts } from '../repositories/products';
import type { FunctionDeclaration } from './gemini';

/**
 * Серверные инструменты ИИ. Инструменты чтения обращаются только к данным текущего
 * пользователя через подготовленные запросы; произвольного SQL нет. Инструменты propose_*
 * ничего не меняют: создают предложение, которое пользователь подтверждает в приложении.
 */
export interface ToolContext {
  db: D1Database;
  userId: string;
  today: string;
  now: Date;
  conversationId: string | null;
  memoryEnabled: boolean;
  /** Согласие health_data_ai: без него данные восстановления (сон, пульс, шаги) модели не передаются. */
  healthDataEnabled: boolean;
}

export interface ProposalRef {
  id: string;
  type: AiProposalType;
  payload: unknown;
}

export interface ToolResult {
  response: Record<string, unknown>;
  proposal?: ProposalRef;
}

const S = (description: string, extra: Record<string, unknown> = {}) => ({
  type: 'STRING',
  description,
  ...extra,
});
const N = (description: string) => ({ type: 'NUMBER', description });
const I = (description: string) => ({ type: 'INTEGER', description });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'OBJECT',
  properties,
  required,
});

export const READ_TOOLS: FunctionDeclaration[] = [
  {
    name: 'get_daily_nutrition',
    description: 'Записи дневника питания и суммы КБЖУ за день пользователя.',
    parameters: obj({ date: S('Дата ГГГГ-ММ-ДД; по умолчанию сегодня') }),
  },
  {
    name: 'get_workout_history',
    description: 'Завершённые тренировки: упражнения, рабочие подходы, вес, повторы, RPE.',
    parameters: obj({ days: I('За сколько последних дней, 1–90 (по умолчанию 14)') }),
  },
  {
    name: 'get_body_measurements',
    description: 'Замеры тела (вес, процент жира, обхваты) за период.',
    parameters: obj({
      metric: S(
        'weight, body_fat_percent, chest, waist, hips, neck, shoulders, biceps, forearm, quadriceps, calf',
      ),
      days: I('За сколько дней, 1–365 (по умолчанию 90)'),
    }),
  },
  {
    name: 'get_recovery_summary',
    description: 'Сон, самочувствие (1–5), шаги и пульс покоя по дням.',
    parameters: obj({ days: I('За сколько дней, 1–30 (по умолчанию 7)') }),
  },
  {
    name: 'search_exercises',
    description: 'Поиск упражнений каталога по названию и/или основной мышце.',
    parameters: obj({
      query: S('Часть названия'),
      muscle: S(
        'Мышца: chest, back, lats, traps, lower_back, shoulders, biceps, triceps, forearms, abs, obliques, glutes, quadriceps, hamstrings, adductors, calves',
      ),
    }),
  },
  {
    name: 'search_products',
    description: 'Поиск продуктов в базе с КБЖУ на 100 г/мл.',
    parameters: obj({ query: S('Название продукта') }, ['query']),
  },
  {
    name: 'search_recipes',
    description: 'Поиск рецептов каталога с КБЖУ на порцию.',
    parameters: obj({
      query: S('Часть названия (необязательно)'),
      max_calories: N('Максимум ккал на порцию (необязательно)'),
    }),
  },
  {
    name: 'calculate_macros',
    description: 'Точный расчёт КБЖУ для набора продуктов из базы по граммовкам.',
    parameters: obj(
      {
        items: {
          type: 'ARRAY',
          items: obj(
            { product_id: S('id продукта из search_products'), grams: N('граммы или мл') },
            ['product_id', 'grams'],
          ),
        },
      },
      ['items'],
    ),
  },
  {
    name: 'get_calendar',
    description:
      'События календаря пользователя (тренировки, приёмы пищи, замеры, сон, восстановление, свои) за период, а также дни с завершёнными тренировками.',
    parameters: obj({
      from: S('Начало периода ГГГГ-ММ-ДД; по умолчанию сегодня'),
      to: S(
        'Конец периода ГГГГ-ММ-ДД включительно; не дальше 62 дней от начала (по умолчанию +7 дней)',
      ),
    }),
  },
  {
    name: 'calculate_training_volume',
    description:
      'Взвешенные рабочие подходы по мышечным группам за период (детерминированный расчёт).',
    parameters: obj({ days: I('7 или 30 (по умолчанию 7)') }),
  },
];

export const PROPOSAL_TOOLS: FunctionDeclaration[] = [
  {
    name: 'propose_food_entry',
    description:
      'Предложить запись в дневник питания. Не сохраняет: пользователь подтвердит в приложении.',
    parameters: obj(
      {
        date: S('ГГГГ-ММ-ДД'),
        meal: S('breakfast, lunch, dinner или snack', {
          enum: ['breakfast', 'lunch', 'dinner', 'snack'],
        }),
        name: S('Название блюда или продукта'),
        amount: N('Количество'),
        unit: S('g, ml или serving', { enum: ['g', 'ml', 'serving'] }),
        calories: N('ккал'),
        protein_g: N('белки, г (если известно)'),
        fat_g: N('жиры, г (если известно)'),
        carbs_g: N('углеводы, г (если известно)'),
        is_estimate: { type: 'BOOLEAN', description: 'true, если значения оценочные' },
        source: S(
          'Откуда значения: database — из search_products/search_recipes, user_input — назвал пользователь, photo_estimate — оценка',
          {
            enum: ['database', 'user_input', 'photo_estimate', 'label_ocr'],
          },
        ),
      },
      ['meal', 'name', 'amount', 'unit', 'calories', 'is_estimate'],
    ),
  },
  {
    name: 'propose_goal_update',
    description:
      'Предложить новую дневную норму КБЖУ. Только умеренные изменения с обоснованием. Пользователь подтвердит.',
    parameters: obj(
      {
        calories: I('ккал'),
        protein_g: I('белки, г'),
        fat_g: I('жиры, г'),
        carbs_g: I('углеводы, г'),
        water_ml: I('вода, мл (необязательно)'),
        reason: S('Короткое обоснование на русском'),
      },
      ['calories', 'protein_g', 'fat_g', 'carbs_g', 'reason'],
    ),
  },
  {
    name: 'propose_calendar_event',
    description:
      'Предложить событие в календаре: создать новое, перенести или изменить существующее (event_id из get_calendar) или удалить (remove=true). Не сохраняет: пользователь подтвердит. Для нескольких событий вызывай несколько раз.',
    parameters: obj(
      {
        event_id: S('id существующего события для изменения или удаления; пусто — новое событие'),
        remove: { type: 'BOOLEAN', description: 'true — удалить событие event_id' },
        kind: S('Тип события', { enum: [...PLANNED_EVENT_KINDS] }),
        title: S('Название, до 120 символов'),
        date: S('ГГГГ-ММ-ДД'),
        time: S('ЧЧ:ММ по местному времени; пусто — на весь день'),
        duration_min: I('Длительность в минутах (необязательно)'),
        remind_before_min: I('За сколько минут напомнить (необязательно, 0–1440)'),
        notes: S('Заметка (необязательно)'),
        reason: S('Коротко, зачем это событие или изменение'),
      },
      ['kind', 'title', 'date'],
    ),
  },
  {
    name: 'propose_memory_entry',
    description:
      'Предложить сохранить факт в персональную память. Только если пользователь явно попросил запомнить.',
    parameters: obj(
      {
        category: S('Категория', {
          enum: [
            'food_preference',
            'favorite_exercise',
            'disliked_exercise',
            'limitation',
            'training_preference',
            'custom_goal',
            'confirmed_fact',
          ],
        }),
        content: S('Факт одной фразой'),
      },
      ['category', 'content'],
    ),
  },
];

const clampInt = (v: unknown, min: number, max: number, def: number) => {
  const n = typeof v === 'number' ? Math.round(v) : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};
const str = (v: unknown, max = 100) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function runTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  const { db, userId } = ctx;
  switch (name) {
    case 'get_daily_nutrition': {
      const date = DATE_RE.test(str(args.date)) ? str(args.date) : ctx.today;
      const { results } = await db
        .prepare(
          `SELECT name, amount, unit, calories, protein_g, fat_g, carbs_g, meal_type_id, is_estimate
           FROM food_entries WHERE user_id = ? AND local_date = ? AND deleted_at IS NULL ORDER BY eaten_at`,
        )
        .bind(userId, date)
        .all();
      return { response: { date, entries: results } };
    }
    case 'get_workout_history': {
      const days = clampInt(args.days, 1, 90, 14);
      const { results } = await db
        .prepare(
          `SELECT w.local_date AS date, w.name AS workout, e.exercise_id, x.name_ru AS exercise,
                  s.set_index, s.weight_kg, s.reps, s.duration_sec, s.rpe
           FROM workout_sets s
           JOIN workout_session_exercises e ON e.id = s.session_exercise_id
           JOIN workout_sessions w ON w.id = e.session_id
           LEFT JOIN exercises x ON x.id = e.exercise_id
           WHERE w.user_id = ? AND w.status = 'completed' AND w.deleted_at IS NULL AND e.deleted_at IS NULL
             AND s.deleted_at IS NULL AND s.completed = 1 AND s.set_type <> 'warmup' AND w.local_date >= ?
           ORDER BY w.started_at DESC, e.sort_order, s.set_index LIMIT 400`,
        )
        .bind(userId, addDays(ctx.today, -days))
        .all();
      return { response: { days, sets: results } };
    }
    case 'get_body_measurements': {
      const days = clampInt(args.days, 1, 365, 90);
      const metric = str(args.metric, 40) || 'weight';
      const { results } = await db
        .prepare(
          `SELECT m.local_date AS date, v.metric, v.side, v.value, v.unit, v.method
           FROM body_measurement_values v JOIN body_measurements m ON m.id = v.measurement_id
           WHERE m.user_id = ? AND m.deleted_at IS NULL AND v.metric = ? AND m.local_date >= ?
           ORDER BY m.measured_at LIMIT 200`,
        )
        .bind(userId, metric, addDays(ctx.today, -days))
        .all();
      return { response: { metric, days, values: results } };
    }
    case 'get_recovery_summary': {
      if (!ctx.healthDataEnabled)
        return { response: { error: 'consent_required', consent: 'health_data_ai' } };
      const days = clampInt(args.days, 1, 30, 7);
      const { results } = await db
        .prepare(
          `SELECT local_date AS date, sleep_minutes, sleep_quality, fatigue, stress, soreness, readiness,
                  steps, resting_heart_rate FROM recovery_entries
           WHERE user_id = ? AND deleted_at IS NULL AND local_date >= ? ORDER BY local_date`,
        )
        .bind(userId, addDays(ctx.today, -days))
        .all();
      return {
        response: { days, entries: results, note: 'Оценки 1–5 субъективные, не медицинские' },
      };
    }
    case 'search_exercises': {
      const q = str(args.query);
      const muscle = str(args.muscle, 40);
      const { results } = await db
        .prepare(
          `SELECT id, name_ru, primary_muscle_id, difficulty, load_type FROM exercises
           WHERE status = 'published' AND (?1 = '' OR lower(name_ru) LIKE lower(?2) OR lower(name_en) LIKE lower(?2))
             AND (?3 = '' OR primary_muscle_id = ?3)
           ORDER BY name_ru LIMIT 20`,
        )
        .bind(q, `%${q}%`, muscle)
        .all();
      return { response: { exercises: results } };
    }
    case 'search_products': {
      const q = str(args.query);
      if (!q) return { response: { products: [] } };
      const products = await searchProducts(db, q, 10);
      return {
        response: {
          products: products.map((p) => ({
            id: p.id,
            name: p.name,
            brand: p.brand,
            per_100: p.per100,
            base_unit: p.baseUnit,
            serving_size: p.servingSize,
          })),
        },
      };
    }
    case 'search_recipes': {
      const q = str(args.query);
      const maxKcal = num(args.max_calories);
      const { results } = await db
        .prepare(
          `SELECT r.id, r.title_ru AS title, r.prep_time_min, r.servings, r.tags_json,
                  round(sum(i.grams * n.calories / 100.0) / r.servings) AS calories,
                  round(sum(i.grams * n.protein_g / 100.0) / r.servings, 1) AS protein_g,
                  round(sum(i.grams * n.fat_g / 100.0) / r.servings, 1) AS fat_g,
                  round(sum(i.grams * n.carbs_g / 100.0) / r.servings, 1) AS carbs_g
           FROM recipes r
           JOIN recipe_ingredients i ON i.recipe_id = r.id AND i.optional = 0
           LEFT JOIN product_nutrition n ON n.product_id = i.product_id
           WHERE r.user_id IS NULL AND r.status = 'published' AND r.deleted_at IS NULL
             AND (?1 = '' OR lower(r.title_ru) LIKE lower(?2))
           GROUP BY r.id HAVING (?3 IS NULL OR calories <= ?3) ORDER BY r.title_ru LIMIT 15`,
        )
        .bind(q, `%${q}%`, maxKcal)
        .all();
      return { response: { recipes: results, note: 'КБЖУ на порцию рассчитаны по ингредиентам' } };
    }
    case 'calculate_macros': {
      const items = Array.isArray(args.items) ? args.items.slice(0, 30) : [];
      const out: Record<string, unknown>[] = [];
      const total = { calories: 0, protein_g: 0, fat_g: 0, carbs_g: 0 };
      let unknown = false;
      for (const raw of items) {
        const it = (raw ?? {}) as Record<string, unknown>;
        const grams = num(it.grams);
        const id = str(it.product_id, 80);
        if (!grams || grams <= 0 || !id) continue;
        const n = await db
          .prepare(
            `SELECT p.name, n.calories, n.protein_g, n.fat_g, n.carbs_g FROM products p
             LEFT JOIN product_nutrition n ON n.product_id = p.id WHERE p.id = ? AND p.deleted_at IS NULL`,
          )
          .bind(id)
          .first<{
            name: string;
            calories: number | null;
            protein_g: number | null;
            fat_g: number | null;
            carbs_g: number | null;
          }>();
        if (!n) {
          out.push({ product_id: id, error: 'not_found' });
          continue;
        }
        const k = grams / 100;
        const row = {
          product_id: id,
          name: n.name,
          grams,
          calories: n.calories === null ? null : round(n.calories * k, 0),
          protein_g: n.protein_g === null ? null : round(n.protein_g * k, 1),
          fat_g: n.fat_g === null ? null : round(n.fat_g * k, 1),
          carbs_g: n.carbs_g === null ? null : round(n.carbs_g * k, 1),
        };
        for (const key of ['calories', 'protein_g', 'fat_g', 'carbs_g'] as const) {
          if (row[key] === null) unknown = true;
          else total[key] += row[key];
        }
        out.push(row);
      }
      return {
        response: {
          items: out,
          total: {
            calories: round(total.calories, 0),
            protein_g: round(total.protein_g, 1),
            fat_g: round(total.fat_g, 1),
            carbs_g: round(total.carbs_g, 1),
          },
          has_unknown_values: unknown,
        },
      };
    }
    case 'calculate_training_volume': {
      const days = clampInt(args.days, 1, 30, 7) > 7 ? 30 : 7;
      const { results } = await db
        .prepare(
          `SELECT w.local_date, e.exercise_id, s.set_type, s.rpe, x.primary_muscle_id,
                  (SELECT group_concat(muscle_group_id) FROM exercise_muscles m
                   WHERE m.exercise_id = e.exercise_id AND m.role = 'secondary') AS secondary
           FROM workout_sets s
           JOIN workout_session_exercises e ON e.id = s.session_exercise_id
           JOIN workout_sessions w ON w.id = e.session_id
           JOIN exercises x ON x.id = e.exercise_id
           WHERE w.user_id = ? AND w.status = 'completed' AND w.deleted_at IS NULL AND e.deleted_at IS NULL
             AND s.deleted_at IS NULL AND s.completed = 1 AND w.local_date >= ?`,
        )
        .bind(userId, addDays(ctx.today, -(days - 1)))
        .all<{
          local_date: string;
          exercise_id: string;
          set_type: MuscleSet['setType'];
          rpe: number | null;
          primary_muscle_id: string;
          secondary: string | null;
        }>();
      const sets: MuscleSet[] = results.map((r) => ({
        localDate: r.local_date,
        exerciseId: r.exercise_id,
        primaryMuscleId: r.primary_muscle_id,
        secondaryMuscleIds: r.secondary ? r.secondary.split(',') : [],
        setType: r.set_type,
        completed: true,
        rpe: r.rpe,
      }));
      const load = muscleLoad(sets, days === 7 ? 'week' : 'month', ctx.today);
      return {
        response: {
          days,
          muscles: [...load.values()].map((m) => ({
            muscle: m.muscleId,
            primary_sets: m.primarySets,
            secondary_sets: m.secondarySets,
            weighted_sets: m.effectiveSets,
            level: m.level,
          })),
          method:
            'основная мышца ×1, вспомогательная ×0,5, поправка на RPE; это объём, не восстановление',
        },
      };
    }
    case 'propose_food_entry': {
      const parsed = aiFoodEntryProposalSchema.safeParse({
        localDate: DATE_RE.test(str(args.date)) ? str(args.date) : ctx.today,
        meal: args.meal,
        name: args.name,
        amount: args.amount,
        unit: args.unit,
        calories: args.calories,
        proteinG: num(args.protein_g),
        fatG: num(args.fat_g),
        carbsG: num(args.carbs_g),
        source: ['database', 'user_input', 'photo_estimate', 'label_ocr'].includes(str(args.source))
          ? str(args.source)
          : args.is_estimate === false
            ? 'user_input'
            : 'photo_estimate',
        isEstimate: args.is_estimate !== false,
      });
      if (!parsed.success) return invalid(parsed.error.issues);
      return propose(ctx, 'food_entry', parsed.data);
    }
    case 'propose_goal_update': {
      const parsed = aiGoalUpdateProposalSchema.safeParse({
        calories: args.calories,
        proteinG: args.protein_g,
        fatG: args.fat_g,
        carbsG: args.carbs_g,
        waterMl: num(args.water_ml),
        reason: args.reason,
      });
      if (!parsed.success) return invalid(parsed.error.issues);
      return propose(ctx, 'goal_update', parsed.data);
    }
    case 'get_calendar': {
      const from = DATE_RE.test(str(args.from)) ? str(args.from) : ctx.today;
      let to = DATE_RE.test(str(args.to)) ? str(args.to) : addDays(from, 7);
      if (to < from) to = from;
      if (to > addDays(from, 62)) to = addDays(from, 62);
      const [events, workouts] = await Promise.all([
        db
          .prepare(
            `SELECT id, kind, title, local_date AS date, local_time AS time, duration_min,
                    remind_before_min, notes, completed_at IS NOT NULL AS done
             FROM planned_events WHERE user_id = ? AND deleted_at IS NULL AND local_date BETWEEN ? AND ?
             ORDER BY local_date, coalesce(local_time, '') LIMIT 200`,
          )
          .bind(userId, from, to)
          .all(),
        db
          .prepare(
            `SELECT local_date AS date, name FROM workout_sessions
             WHERE user_id = ? AND deleted_at IS NULL AND status = 'completed' AND local_date BETWEEN ? AND ?
             ORDER BY started_at`,
          )
          .bind(userId, from, to)
          .all(),
      ]);
      return {
        response: {
          from,
          to,
          today: ctx.today,
          events: events.results,
          completed_workouts: workouts.results,
        },
      };
    }
    case 'propose_calendar_event': {
      const eventId = str(args.event_id, 80) || null;
      const remove = args.remove === true;
      let existing: Record<string, unknown> | null = null;
      if (eventId) {
        existing = await db
          .prepare(
            `SELECT kind, title, local_date, local_time, duration_min, remind_before_min, notes
             FROM planned_events WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
          )
          .bind(eventId, userId)
          .first();
        if (!existing)
          return { response: { error: 'event_not_found', message: 'Нет такого события' } };
      }
      const pick = (key: string, column: string) =>
        args[key] !== undefined && args[key] !== '' ? args[key] : (existing?.[column] ?? null);
      const parsed = aiPlannedEventProposalSchema.safeParse({
        eventId,
        remove,
        kind: pick('kind', 'kind'),
        title: pick('title', 'title'),
        localDate: DATE_RE.test(str(args.date)) ? str(args.date) : (existing?.local_date ?? null),
        localTime: pick('time', 'local_time'),
        durationMin: num(pick('duration_min', 'duration_min')),
        remindBeforeMin: num(pick('remind_before_min', 'remind_before_min')),
        notes: pick('notes', 'notes'),
        reason: str(args.reason, 300) || null,
      });
      if (!parsed.success) return invalid(parsed.error.issues);
      return propose(ctx, 'planned_event', parsed.data);
    }
    case 'propose_memory_entry': {
      if (!ctx.memoryEnabled)
        return { response: { error: 'memory_disabled', message: 'Пользователь отключил память' } };
      const parsed = aiMemoryEntrySchema.safeParse({
        category: args.category,
        content: args.content,
      });
      if (!parsed.success) return invalid(parsed.error.issues);
      return propose(ctx, 'memory_entry', parsed.data);
    }
    default:
      return { response: { error: 'unknown_tool' } };
  }
}

function invalid(issues: { path: PropertyKey[]; message: string }[]): ToolResult {
  return {
    response: {
      error: 'validation_failed',
      issues: issues.slice(0, 5).map((i) => `${i.path.map(String).join('.')}: ${i.message}`),
    },
  };
}

async function propose(
  ctx: ToolContext,
  type: AiProposalType,
  payload: unknown,
): Promise<ToolResult> {
  const id = crypto.randomUUID();
  const now = ctx.now.toISOString();
  await ctx.db
    .prepare(
      `INSERT INTO ai_proposed_actions (id, user_id, conversation_id, action_type, payload_json, status, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(
      id,
      ctx.userId,
      ctx.conversationId,
      type,
      JSON.stringify(payload),
      now,
      new Date(ctx.now.getTime() + 7 * 86_400_000).toISOString(),
    )
    .run();
  return {
    response: { proposal_id: id, status: 'pending_user_confirmation' },
    proposal: { id, type, payload },
  };
}
