/**
 * @volt/validation — Zod-схемы запросов API, общие для Workers и мобильного клиента.
 */
import { z } from 'zod';
import {
  ACTIVITY_LEVELS,
  ALLERGEN_CODES,
  BMR_SEX_VALUES,
  EXPERIENCE_LEVELS,
  GOAL_TYPES,
  LOAD_TYPES,
  LOCALES,
  SET_TYPES,
  SYNC_ENTITIES,
  SYNC_OPERATIONS,
  TRAINING_LOCATIONS,
  UNIT_SYSTEMS,
} from '@volt/types';

export const uuid = z.uuid();
export const isoTimestamp = z.iso.datetime({ offset: false });
export const localDate = z.iso.date();
const shortText = (max: number) => z.string().trim().max(max);
const tagList = z.array(shortText(60).min(1)).max(50);

// ───────────────────────── Auth ─────────────────────────

export const passwordSchema = z
  .string()
  .min(10, 'PASSWORD_TOO_SHORT')
  .max(128, 'PASSWORD_TOO_LONG');

export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));

/** Версия условий использования и политики конфиденциальности, которые пользователь принял при входе. */
export const LEGAL_VERSION = '1.0';

export const deviceInfoSchema = z.object({
  deviceName: shortText(80).optional(),
  platform: z.enum(['android', 'ios', 'web']).optional(),
  acceptedTerms: z
    .string()
    .regex(/^\d{1,3}\.\d{1,3}$/)
    .optional(),
});

export const googleSignInSchema = deviceInfoSchema.extend({
  idToken: z.string().min(20).max(4096),
  /** Nonce, переданный в запрос авторизации Google (защита от повтора). */
  nonce: z.string().min(16).max(128).optional(),
});

export const emailRegisterSchema = deviceInfoSchema.extend({
  email: emailSchema,
  password: passwordSchema,
  displayName: shortText(60).optional(),
});

export const emailLoginSchema = deviceInfoSchema.extend({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const guestSignInSchema = deviceInfoSchema;

export const refreshSchema = z.object({
  refreshToken: z.string().min(32).max(512),
});

export const verifyEmailSchema = z.object({ token: z.string().min(32).max(256) });
export const requestPasswordResetSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({
  token: z.string().min(32).max(256),
  password: passwordSchema,
});

// ───────────────────────── Profile & goals ─────────────────────────

export const profileDataSchema = z.object({
  displayName: shortText(60),
  birthDate: localDate.nullable(),
  bmrSex: z.enum(BMR_SEX_VALUES).nullable(),
  heightCm: z.number().min(100).max(250).nullable(),
  currentWeightKg: z.number().min(25).max(350).nullable(),
  targetWeightKg: z.number().min(25).max(350).nullable(),
  activityLevel: z.enum(ACTIVITY_LEVELS).nullable(),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).nullable(),
  trainingLocation: z.enum(TRAINING_LOCATIONS).nullable(),
  trainingDaysPerWeek: z.number().int().min(1).max(7).nullable(),
  sessionDurationMin: z.number().int().min(10).max(240).nullable(),
  equipment: tagList,
  foodPreferences: tagList,
  allergies: tagList,
  dietaryRestrictions: tagList,
  injuries: tagList,
  sleepTargetHours: z.number().min(3).max(14).nullable(),
  unitSystem: z.enum(UNIT_SYSTEMS),
  locale: z.enum(LOCALES),
  timezone: z.string().min(1).max(64),
  onboardingCompletedAt: isoTimestamp.nullable(),
});
export type ProfileData = z.infer<typeof profileDataSchema>;

export const profilePatchSchema = profileDataSchema.partial().extend({
  /** Оптимистическая блокировка: версия, на которой основано изменение. */
  baseVersion: z.number().int().min(0),
});

export const goalDataSchema = z.object({
  goalType: z.enum(GOAL_TYPES),
  calories: z.number().int().min(800).max(8000),
  proteinG: z.number().int().min(0).max(600),
  fatG: z.number().int().min(0).max(400),
  carbsG: z.number().int().min(0).max(1200),
  waterMl: z.number().int().min(0).max(10000),
  manualCalories: z.boolean(),
  isActive: z.boolean(),
  startedAt: isoTimestamp,
});
export type GoalData = z.infer<typeof goalDataSchema>;

// ───────────────────────── Journal entities ─────────────────────────

export const waterEntryDataSchema = z.object({
  localDate,
  amountMl: z.number().int().min(1).max(5000),
  consumedAt: isoTimestamp,
});
export type WaterEntryData = z.infer<typeof waterEntryDataSchema>;

export const MEASUREMENT_METRICS = [
  'weight',
  'body_fat_percent',
  'chest',
  'waist',
  'hips',
  'neck',
  'shoulders',
  'biceps',
  'forearm',
  'quadriceps',
  'calf',
] as const;
const PAIRED_METRICS = new Set(['biceps', 'forearm', 'quadriceps', 'calf']);

export const measurementValueSchema = z
  .object({
    metric: z.enum(MEASUREMENT_METRICS),
    side: z.enum(['none', 'left', 'right']).default('none'),
    value: z.number().positive().max(1000),
    unit: z.enum(['kg', 'lb', 'cm', 'in', 'percent']),
    method: z
      .enum(['bia_scale', 'calipers', 'dexa', 'navy_formula', 'visual_estimate', 'other'])
      .nullable()
      .optional(),
  })
  .superRefine((v, ctx) => {
    const expectedUnits =
      v.metric === 'weight'
        ? ['kg', 'lb']
        : v.metric === 'body_fat_percent'
          ? ['percent']
          : ['cm', 'in'];
    if (!expectedUnits.includes(v.unit))
      ctx.addIssue({ code: 'custom', message: 'UNIT_MISMATCH', path: ['unit'] });
    if (v.side !== 'none' && !PAIRED_METRICS.has(v.metric)) {
      ctx.addIssue({ code: 'custom', message: 'SIDE_NOT_APPLICABLE', path: ['side'] });
    }
    if (v.metric === 'body_fat_percent' && v.value > 75) {
      ctx.addIssue({ code: 'custom', message: 'BODY_FAT_OUT_OF_RANGE', path: ['value'] });
    }
  });

export const bodyMeasurementDataSchema = z
  .object({
    localDate,
    measuredAt: isoTimestamp,
    note: shortText(500).nullable(),
    source: z.enum(['manual', 'health_connect', 'import']).default('manual'),
    values: z.array(measurementValueSchema).min(1).max(30),
  })
  .superRefine((m, ctx) => {
    const keys = new Set<string>();
    for (const v of m.values) {
      const k = `${v.metric}:${v.side}`;
      if (keys.has(k))
        ctx.addIssue({ code: 'custom', message: 'DUPLICATE_METRIC', path: ['values'] });
      keys.add(k);
    }
  });
export type BodyMeasurementData = z.infer<typeof bodyMeasurementDataSchema>;

const nutrientValue = z.number().min(0).max(100000).nullable();

/** Контрольная цифра GTIN (GS1, mod 10) — для проверки GTIN-14 без зависимости от calculations. */
function isValidGtin14(code: string): boolean {
  if (!/^\d{14}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(code[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(code[13]);
}

const per100 = (max: number) => z.number().min(0).max(max).nullable();

/** Пищевая ценность на 100 г / 100 мл. null — неизвестно (не ноль). */
export const nutrientsPer100Schema = z
  .object({
    calories: per100(950),
    proteinG: per100(100),
    fatG: per100(100),
    carbsG: per100(100),
    fiberG: per100(100),
    sugarG: per100(100),
    saltG: per100(100),
    saturatedFatG: per100(100),
  })
  .refine((n) => (n.proteinG ?? 0) + (n.fatG ?? 0) + (n.carbsG ?? 0) <= 105, {
    message: 'MACROS_EXCEED_100G',
  })
  .refine((n) => n.sugarG === null || n.carbsG === null || n.sugarG <= n.carbsG + 0.5, {
    message: 'SUGAR_EXCEEDS_CARBS',
  })
  .refine((n) => n.saturatedFatG === null || n.fatG === null || n.saturatedFatG <= n.fatG + 0.5, {
    message: 'SATURATED_EXCEEDS_FAT',
  });

export const userProductDataSchema = z.object({
  name: shortText(160).min(1),
  brand: shortText(120).nullable(),
  gtin14: z.string().refine(isValidGtin14, 'GTIN_INVALID').nullable(),
  baseUnit: z.enum(['g', 'ml']),
  servingSize: z.number().positive().max(5000).nullable(),
  densityGPerMl: z.number().min(0.2).max(3).nullable(),
  nutrition: nutrientsPer100Schema,
  allergens: z.array(z.enum(ALLERGEN_CODES)).max(ALLERGEN_CODES.length),
  source: z.enum(['user_input', 'label_ocr']),
});
export type UserProductData = z.infer<typeof userProductDataSchema>;

export const foodEntryDataSchema = z.object({
  localDate,
  mealTypeId: z.string().min(1).max(64),
  productId: z.string().max(64).nullable(),
  userProductId: uuid.nullable(),
  recipeId: z.string().max(64).nullable(),
  name: shortText(160).min(1),
  amount: z.number().min(0).max(100000),
  unit: z.enum(['g', 'ml', 'serving', 'kcal_quick']),
  calories: nutrientValue,
  proteinG: nutrientValue,
  fatG: nutrientValue,
  carbsG: nutrientValue,
  fiberG: nutrientValue,
  sugarG: nutrientValue,
  saltG: nutrientValue,
  saturatedFatG: nutrientValue,
  source: z.enum([
    'database',
    'user_input',
    'label_ocr',
    'photo_estimate',
    'menu',
    'receipt',
    'recipe',
    'quick_add',
  ]),
  isEstimate: z.boolean(),
  eatenAt: isoTimestamp,
});
export type FoodEntryData = z.infer<typeof foodEntryDataSchema>;

export const workoutSessionDataSchema = z.object({
  programDayId: z.string().max(64).nullable(),
  name: shortText(120).min(1),
  status: z.enum(['active', 'completed', 'abandoned']),
  localDate,
  startedAt: isoTimestamp,
  finishedAt: isoTimestamp.nullable(),
  pausedTotalMs: z.number().int().min(0),
  perceivedDifficulty: z.number().int().min(1).max(10).nullable(),
  bodyweightKg: z.number().min(25).max(350).nullable(),
  notes: shortText(2000).nullable(),
});
export type WorkoutSessionData = z.infer<typeof workoutSessionDataSchema>;

export const workoutSessionExerciseDataSchema = z
  .object({
    sessionId: uuid,
    exerciseId: z.string().max(64).nullable(),
    userExerciseId: uuid.nullable(),
    sortOrder: z.number().int().min(0).max(500),
    supersetGroup: z.number().int().min(0).max(100).nullable(),
    repMin: z.number().int().min(1).max(100).nullable(),
    repMax: z.number().int().min(1).max(100).nullable(),
    restSec: z.number().int().min(0).max(1800).nullable(),
    notes: shortText(1000).nullable(),
  })
  .refine((v) => (v.exerciseId === null) !== (v.userExerciseId === null), {
    message: 'EXACTLY_ONE_EXERCISE_REF',
  })
  .refine((v) => v.repMin === null || v.repMax === null || v.repMin <= v.repMax, {
    message: 'REP_RANGE_INVALID',
  });
export type WorkoutSessionExerciseData = z.infer<typeof workoutSessionExerciseDataSchema>;

export const workoutSetDataSchema = z.object({
  sessionExerciseId: uuid,
  setIndex: z.number().int().min(0).max(200),
  setType: z.enum(SET_TYPES),
  loadType: z.enum(LOAD_TYPES),
  weightKg: z.number().min(0).max(1000).nullable(),
  reps: z.number().int().min(0).max(1000).nullable(),
  durationSec: z.number().int().min(0).max(86400).nullable(),
  distanceM: z.number().min(0).max(1_000_000).nullable(),
  rpe: z.number().min(1).max(10).nullable(),
  rir: z.number().int().min(0).max(10).nullable(),
  unilateral: z.boolean(),
  completed: z.boolean(),
  completedAt: isoTimestamp.nullable(),
});
export type WorkoutSetData = z.infer<typeof workoutSetDataSchema>;

const score = z.number().int().min(1).max(5).nullable();
export const recoveryEntryDataSchema = z.object({
  localDate,
  sleepQuality: score,
  fatigue: score,
  stress: score,
  soreness: score,
  readiness: score,
  notes: shortText(1000).nullable(),
  /** Длительность сна, мин; null — неизвестно (не ноль). */
  sleepMinutes: z.number().int().min(0).max(1440).nullable().default(null),
  steps: z.number().int().min(0).max(200_000).nullable().default(null),
  restingHeartRate: z.number().int().min(25).max(220).nullable().default(null),
  /** Откуда пришли сон/шаги/пульс: ручной ввод или Health Connect (с пакетом источника). */
  dataSources: z.array(shortText(120).min(1)).max(10).default([]),
});
export type RecoveryEntryData = z.infer<typeof recoveryEntryDataSchema>;

/** Журнал спортивных добавок (добровольный). Дозировку задаёт пользователь. */
export const supplementEntryDataSchema = z.object({
  name: shortText(120).min(1),
  dosage: shortText(60).nullable(),
  takenAt: isoTimestamp,
  localDate,
});
export type SupplementEntryData = z.infer<typeof supplementEntryDataSchema>;

export const PLANNED_EVENT_KINDS = [
  'workout',
  'meal',
  'measurement',
  'sleep',
  'recovery',
  'custom',
] as const;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** Событие календаря. Время необязательно (событие на весь день). */
export const plannedEventDataSchema = z.object({
  kind: z.enum(PLANNED_EVENT_KINDS),
  title: shortText(120).min(1),
  localDate,
  localTime: hhmm.nullable(),
  durationMin: z.number().int().min(1).max(1440).nullable(),
  /** За сколько минут напомнить; null — без напоминания. */
  remindBeforeMin: z.number().int().min(0).max(1440).nullable(),
  /** День программы для тренировки — чтобы запустить её из календаря. */
  programDayId: shortText(80).nullable(),
  notes: shortText(1000).nullable(),
  completedAt: isoTimestamp.nullable(),
});
export type PlannedEventData = z.infer<typeof plannedEventDataSchema>;

/** Схема данных для каждой синхронизируемой сущности. */
export const syncEntityDataSchemas = {
  profiles: profileDataSchema,
  user_goals: goalDataSchema,
  water_entries: waterEntryDataSchema,
  body_measurements: bodyMeasurementDataSchema,
  user_products: userProductDataSchema,
  food_entries: foodEntryDataSchema,
  workout_sessions: workoutSessionDataSchema,
  workout_session_exercises: workoutSessionExerciseDataSchema,
  workout_sets: workoutSetDataSchema,
  recovery_entries: recoveryEntryDataSchema,
  supplement_entries: supplementEntryDataSchema,
  planned_events: plannedEventDataSchema,
} as const satisfies Record<(typeof SYNC_ENTITIES)[number], z.ZodType>;

// ───────────────────────── Sync ─────────────────────────

export const SYNC_PUSH_MAX_CHANGES = 100;
export const SYNC_PULL_MAX_LIMIT = 500;

export const syncChangeSchema = z.object({
  changeId: uuid,
  entity: z.enum(SYNC_ENTITIES),
  entityId: uuid,
  op: z.enum(SYNC_OPERATIONS),
  baseVersion: z.number().int().min(0),
  data: z.record(z.string(), z.unknown()).nullable(),
  clientUpdatedAt: isoTimestamp,
});

export const syncPushSchema = z.object({
  changes: z.array(syncChangeSchema).min(1).max(SYNC_PUSH_MAX_CHANGES),
});

export const syncPullQuerySchema = z.object({
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(SYNC_PULL_MAX_LIMIT).default(200),
});

/** Проверяет `data` изменения схемой соответствующей сущности. */
export function parseSyncData(entity: (typeof SYNC_ENTITIES)[number], data: unknown) {
  return syncEntityDataSchemas[entity].safeParse(data);
}

export { z };

// ───────────────────────── ИИ: предложения изменений ─────────────────────────

export const AI_MEMORY_CATEGORIES = [
  'food_preference',
  'favorite_exercise',
  'disliked_exercise',
  'limitation',
  'training_preference',
  'custom_goal',
  'confirmed_fact',
] as const;
export type AiMemoryCategory = (typeof AI_MEMORY_CATEGORIES)[number];

export const aiMemoryEntrySchema = z.object({
  category: z.enum(AI_MEMORY_CATEGORIES),
  content: shortText(500).min(1),
});
export type AiMemoryEntry = z.infer<typeof aiMemoryEntrySchema>;

const optMacro = z.number().min(0).max(1000).nullable();

/** Предложение записи в дневник питания. Применяется только после подтверждения пользователем. */
export const aiFoodEntryProposalSchema = z.object({
  localDate,
  meal: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  name: shortText(160).min(1),
  amount: z.number().positive().max(5000),
  unit: z.enum(['g', 'ml', 'serving']),
  calories: z.number().min(0).max(5000),
  proteinG: optMacro,
  fatG: optMacro,
  carbsG: optMacro,
  source: z.enum(['photo_estimate', 'label_ocr', 'user_input', 'database']),
  isEstimate: z.boolean(),
});
export type AiFoodEntryProposal = z.infer<typeof aiFoodEntryProposalSchema>;

/**
 * Предложение новой дневной нормы. Бизнес-ограничения: не ниже 1200 ккал, энергия БЖУ
 * совпадает с калориями в пределах 10 %, белок не выше 3,5 г на кг (проверяется на сервере).
 */
export const aiGoalUpdateProposalSchema = z
  .object({
    calories: z.number().int().min(1200).max(6000),
    proteinG: z.number().int().min(20).max(400),
    fatG: z.number().int().min(20).max(300),
    carbsG: z.number().int().min(0).max(900),
    waterMl: z.number().int().min(1000).max(6000).nullable(),
    reason: shortText(500).min(1),
  })
  .refine(
    (g) => {
      const kcal = g.proteinG * 4 + g.fatG * 9 + g.carbsG * 4;
      return Math.abs(kcal - g.calories) <= g.calories * 0.1;
    },
    { message: 'Калорийность БЖУ должна совпадать с нормой калорий (±10 %)' },
  );
export type AiGoalUpdateProposal = z.infer<typeof aiGoalUpdateProposalSchema>;

/**
 * Предложение ИИ для календаря: новое событие (eventId = null), перенос или изменение
 * существующего, либо его удаление (remove = true). Применяет пользователь в приложении.
 */
export const aiPlannedEventProposalSchema = z
  .object({
    eventId: shortText(80).nullable(),
    remove: z.boolean(),
    kind: z.enum(PLANNED_EVENT_KINDS),
    title: shortText(120).min(1),
    localDate,
    localTime: hhmm.nullable(),
    durationMin: z.number().int().min(1).max(1440).nullable(),
    remindBeforeMin: z.number().int().min(0).max(1440).nullable(),
    notes: shortText(1000).nullable(),
    reason: shortText(300).nullable(),
  })
  .refine((e) => !e.remove || e.eventId !== null, {
    message: 'Для удаления нужен eventId',
  });
export type AiPlannedEventProposal = z.infer<typeof aiPlannedEventProposalSchema>;

export const AI_PROPOSAL_TYPES = [
  'food_entry',
  'goal_update',
  'memory_entry',
  'planned_event',
] as const;
export type AiProposalType = (typeof AI_PROPOSAL_TYPES)[number];

// ───────────────────────── Анализ фото еды (FOOD_VISION) ─────────────────────────

const visionNum = (max: number) => z.number().min(0).max(max).nullable();
const visionRange = (max: number) =>
  z.object({ min: z.number().min(0).max(max), max: z.number().min(0).max(max) }).nullable();
const visionMacros = z.object({
  calories: visionNum(10000),
  protein: visionNum(1000),
  fats: visionNum(1000),
  carbs: visionNum(1000),
});

export const FOOD_VISION_CONFIDENCE = ['high', 'medium', 'low', 'insufficient'] as const;

/**
 * Результат распознавания одного блюда или продукта. Значения — оценка модели:
 * null означает «не видно / неизвестно», а не ноль. Всё редактируется пользователем до сохранения.
 */
export const foodVisionItemSchema = z.object({
  name: z.string().trim().min(1).max(120),
  brand: z.string().trim().max(120).nullable(),
  source: z.enum(['label_ocr', 'photo_estimate', 'menu', 'receipt', 'database', 'user_input']),
  nutrition_basis: z.enum([
    'per_100g',
    'per_100ml',
    'per_serving',
    'per_package',
    'estimated_portion',
  ]),
  portion_grams: z
    .object({
      estimated: z.number().min(0).max(5000).nullable(),
      min: visionNum(5000),
      max: visionNum(5000),
    })
    .nullable(),
  nutrition: visionMacros.nullable(),
  nutrition_per_100g: visionMacros.nullable(),
  calorie_range: visionRange(10000),
  ingredients: z.array(z.string().max(80)).max(30),
  allergens: z.array(z.string().max(60)).max(20),
  allergens_verified: z.boolean(),
  confidence: z.enum(FOOD_VISION_CONFIDENCE),
  is_estimate: z.boolean(),
  requires_confirmation: z.boolean(),
  warnings: z.array(z.string().max(200)).max(10),
  clarifying_questions: z.array(z.string().max(200)).max(5),
});
export type FoodVisionItem = z.infer<typeof foodVisionItemSchema>;

export const foodVisionResultSchema = z.object({
  items: z.array(foodVisionItemSchema).max(10),
  /** Почему распознать не удалось (не еда, нечитаемо и т. п.), если items пуст. */
  unrecognized_reason: z.string().max(300).nullable(),
});
export type FoodVisionResult = z.infer<typeof foodVisionResultSchema>;

// ───────────────────────── ИИ-генератор программ ─────────────────────────

export const aiProgramExerciseSchema = z
  .object({
    exerciseId: z.string().min(1).max(64),
    sets: z.number().int().min(1).max(10),
    repMin: z.number().int().min(1).max(50),
    repMax: z.number().int().min(1).max(50),
    targetRpe: z.number().min(5).max(10).nullable(),
    targetRir: z.number().int().min(0).max(5).nullable(),
    restSec: z.number().int().min(30).max(600),
    notes: z.string().trim().max(200).nullable(),
  })
  .refine((e) => e.repMin <= e.repMax, { message: 'repMin > repMax', path: ['repMax'] });

export const aiProgramDraftSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(600).nullable(),
  goalType: z.enum(GOAL_TYPES),
  splitType: z.enum([
    'full_body',
    'upper_lower',
    'push_pull_legs',
    'body_part',
    'home',
    'strength',
    'custom',
  ]),
  durationWeeks: z.number().int().min(1).max(16),
  level: z.enum(['beginner', 'intermediate', 'advanced']),
  days: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        exercises: z.array(aiProgramExerciseSchema).min(1).max(12),
      }),
    )
    .min(1)
    .max(7),
  progressionRules: z.array(z.string().trim().max(300)).max(8),
  safetyNotes: z.array(z.string().trim().max(300)).max(8),
});
export type AiProgramDraft = z.infer<typeof aiProgramDraftSchema>;

export const aiProgramRequestSchema = z.object({
  daysPerWeek: z.number().int().min(1).max(7).optional(),
  sessionMin: z.number().int().min(20).max(180).optional(),
  goalType: z.enum(GOAL_TYPES).optional(),
  wishes: z.string().trim().max(500).optional(),
});

// ───────────────────────── ИИ-генератор меню ─────────────────────────

const planMacros = {
  calories: z.number().min(0).max(5000),
  proteinG: z.number().min(0).max(400),
  fatG: z.number().min(0).max(400),
  carbsG: z.number().min(0).max(800),
};

export const aiMealPlanSchema = z.object({
  days: z
    .array(
      z.object({
        day: z.number().int().min(1).max(7),
        meals: z
          .array(
            z.object({
              meal: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
              name: z.string().trim().min(1).max(120),
              ingredients: z
                .array(
                  z.object({
                    name: z.string().trim().min(1).max(80),
                    grams: z.number().min(1).max(2000),
                  }),
                )
                .min(1)
                .max(15),
              ...planMacros,
              substitutions: z.array(z.string().trim().max(200)).max(5),
            }),
          )
          .min(1)
          .max(6),
      }),
    )
    .min(1)
    .max(7),
  allergenWarnings: z.array(z.string().trim().max(200)).max(10),
  notes: z.string().trim().max(600).nullable(),
});
export type AiMealPlan = z.infer<typeof aiMealPlanSchema>;

export const aiMealPlanRequestSchema = z.object({
  days: z.number().int().min(1).max(7),
  mealsPerDay: z.number().int().min(2).max(6).optional(),
  wishes: z.string().trim().max(500).optional(),
});

// ───────────────────────── Голосовые команды ─────────────────────────

export const VOICE_COMMANDS = [
  'log_set',
  'log_water',
  'log_food',
  'start_rest',
  'next_exercise',
  'finish_workout',
  'question',
  'unknown',
] as const;

export const voiceCommandSchema = z.object({
  command: z.enum(VOICE_COMMANDS),
  transcript: z.string().trim().max(500),
  exercise: z.string().trim().max(120).nullable(),
  weightKg: z.number().min(0).max(500).nullable(),
  reps: z.number().int().min(1).max(100).nullable(),
  restSec: z.number().int().min(5).max(900).nullable(),
  waterMl: z.number().int().min(10).max(3000).nullable(),
  food: z.string().trim().max(120).nullable(),
  amountG: z.number().min(1).max(3000).nullable(),
  needsClarification: z.boolean(),
  clarificationQuestion: z.string().trim().max(200).nullable(),
  needsConfirmation: z.boolean(),
});
export type VoiceCommand = z.infer<typeof voiceCommandSchema>;

// ───────────────────────── Анализ техники по видео ─────────────────────────

export const TECHNIQUE_CONFIDENCE = ['high', 'medium', 'low', 'insufficient'] as const;

export const techniqueIssueSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(600),
  /** Момент на видео («0:05–0:08»), если модель его указала. */
  timestamp: z.string().trim().max(40).nullable(),
  severity: z.enum(['minor', 'moderate', 'major']),
});

export const techniqueResultSchema = z.object({
  exercise: z.string().trim().max(120).nullable(),
  /** Совпадает ли видимое упражнение с выбранным пользователем; null — упражнение не выбрано. */
  matchesSelected: z.boolean().nullable(),
  videoQuality: z.object({
    rating: z.enum(['good', 'acceptable', 'poor']),
    issues: z.array(z.string().trim().max(200)).max(10),
  }),
  observations: z.array(z.string().trim().max(400)).max(15),
  possibleErrors: z.array(techniqueIssueSchema).max(10),
  recommendations: z.array(z.string().trim().max(400)).max(10),
  limitations: z.array(z.string().trim().max(300)).max(10),
  confidence: z.enum(TECHNIQUE_CONFIDENCE),
  reshootNeeded: z.boolean(),
  reshootTips: z.array(z.string().trim().max(300)).max(8),
});
export type TechniqueResult = z.infer<typeof techniqueResultSchema>;

export const AI_JOB_STATUSES = ['queued', 'running', 'succeeded', 'failed', 'cancelled'] as const;

// ───────────────────────── Умный холодильник ─────────────────────────

export const fridgeProductSchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** Количество словами («полпачки», «3 шт.»), если его видно или пользователь его указал. */
  quantity: z.string().trim().max(40).nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
  needsConfirmation: z.boolean(),
});
export type FridgeProduct = z.infer<typeof fridgeProductSchema>;

export const fridgeRecipeSchema = z.object({
  meal: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  name: z.string().trim().min(1).max(120),
  ingredients: z
    .array(z.object({ name: z.string().trim().min(1).max(80), grams: z.number().min(1).max(2000) }))
    .min(1)
    .max(15),
  missingIngredients: z.array(z.string().trim().min(1).max(80)).max(8),
  steps: z.array(z.string().trim().min(1).max(300)).max(10),
  timeMin: z.number().int().min(1).max(240).nullable(),
  ...planMacros,
});
export type FridgeRecipe = z.infer<typeof fridgeRecipeSchema>;

export const fridgeResultSchema = z.object({
  products: z.array(fridgeProductSchema).max(40),
  recipes: z.array(fridgeRecipeSchema).max(6),
  notes: z.string().trim().max(600).nullable(),
});
export type FridgeResult = z.infer<typeof fridgeResultSchema>;

/** Подтверждённый пользователем список продуктов (второй шаг или ввод вручную). */
export const fridgeListRequestSchema = z.object({
  products: z.array(z.string().trim().min(1).max(80)).min(1).max(40),
  wishes: z.string().trim().max(300).optional(),
});

// ───────────────────────── Анализ прогресса ─────────────────────────

export const progressReportRequestSchema = z.object({
  periodDays: z.union([z.literal(7), z.literal(30), z.literal(90)]),
});

export const progressReportSchema = z.object({
  dataSufficiency: z.enum(['sufficient', 'limited', 'insufficient']),
  summary: z.string().trim().min(1).max(800),
  trends: z.array(z.string().trim().min(1).max(300)).max(8),
  positives: z.array(z.string().trim().min(1).max(300)).max(8),
  concerns: z.array(z.string().trim().min(1).max(300)).max(8),
  suggestions: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(300),
        rationale: z.string().trim().min(1).max(400),
      }),
    )
    .max(6),
  /** Предлагаемое изменение нормы калорий в процентах; сервер ограничивает его ±15%. */
  calorieAdjustmentPct: z.number().min(-15).max(15).nullable(),
});
export type ProgressReport = z.infer<typeof progressReportSchema>;
