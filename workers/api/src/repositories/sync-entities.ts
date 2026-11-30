import type { SyncEntity } from '@volt/types';

/**
 * Описание синхронизируемых сущностей: таблица, соответствие полей API колонкам D1
 * и проверки ссылок на другие записи (защита от IDOR через внешние ключи).
 */
export type ColumnKind = 'text' | 'num' | 'bool' | 'json';

export interface ColumnDef {
  field: string;
  column: string;
  kind: ColumnKind;
}

export interface RefCheck {
  field: string;
  /** SQL с параметрами (?1 = id ссылки, ?2 = user_id), возвращающий строку, если ссылка допустима. */
  sql: string;
}

export interface EntityDef {
  table: SyncEntity;
  columns: ColumnDef[];
  refs: RefCheck[];
  /** Запрещено удаление клиентом (например, профиль удаляется только вместе с аккаунтом). */
  deletable: boolean;
  /** Создание новых записей клиентом запрещено (профиль создаёт сервер). */
  creatable: boolean;
}

const c = (field: string, column: string, kind: ColumnKind = 'text'): ColumnDef => ({
  field,
  column,
  kind,
});

const OWNED = (table: string) =>
  `SELECT 1 FROM ${table} WHERE id = ?1 AND user_id = ?2 AND deleted_at IS NULL`;

export const ENTITY_DEFS: Record<SyncEntity, EntityDef> = {
  profiles: {
    table: 'profiles',
    deletable: false,
    creatable: false,
    refs: [],
    columns: [
      c('displayName', 'display_name'),
      c('birthDate', 'birth_date'),
      c('bmrSex', 'bmr_sex'),
      c('heightCm', 'height_cm', 'num'),
      c('currentWeightKg', 'current_weight_kg', 'num'),
      c('targetWeightKg', 'target_weight_kg', 'num'),
      c('activityLevel', 'activity_level'),
      c('experienceLevel', 'experience_level'),
      c('trainingLocation', 'training_location'),
      c('trainingDaysPerWeek', 'training_days_per_week', 'num'),
      c('sessionDurationMin', 'session_duration_min', 'num'),
      c('equipment', 'equipment_json', 'json'),
      c('foodPreferences', 'food_preferences_json', 'json'),
      c('allergies', 'allergies_json', 'json'),
      c('dietaryRestrictions', 'dietary_restrictions_json', 'json'),
      c('injuries', 'injuries_json', 'json'),
      c('sleepTargetHours', 'sleep_target_hours', 'num'),
      c('unitSystem', 'unit_system'),
      c('locale', 'locale'),
      c('timezone', 'timezone'),
      c('onboardingCompletedAt', 'onboarding_completed_at'),
    ],
  },
  user_goals: {
    table: 'user_goals',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('goalType', 'goal_type'),
      c('calories', 'calories', 'num'),
      c('proteinG', 'protein_g', 'num'),
      c('fatG', 'fat_g', 'num'),
      c('carbsG', 'carbs_g', 'num'),
      c('waterMl', 'water_ml', 'num'),
      c('manualCalories', 'manual_calories', 'bool'),
      c('isActive', 'is_active', 'bool'),
      c('startedAt', 'started_at'),
    ],
  },
  water_entries: {
    table: 'water_entries',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('localDate', 'local_date'),
      c('amountMl', 'amount_ml', 'num'),
      c('consumedAt', 'consumed_at'),
    ],
  },
  body_measurements: {
    table: 'body_measurements',
    deletable: true,
    creatable: true,
    refs: [],
    // values[] хранятся в body_measurement_values (см. SyncRepository).
    columns: [
      c('localDate', 'local_date'),
      c('measuredAt', 'measured_at'),
      c('note', 'note'),
      c('source', 'source'),
    ],
  },
  user_products: {
    table: 'user_products',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('name', 'name'),
      c('brand', 'brand'),
      c('gtin14', 'gtin14'),
      c('baseUnit', 'base_unit'),
      c('servingSize', 'serving_size', 'num'),
      c('densityGPerMl', 'density_g_per_ml', 'num'),
      c('nutrition', 'nutrition_json', 'json'),
      c('allergens', 'allergens_json', 'json'),
      c('source', 'source'),
    ],
  },
  food_entries: {
    table: 'food_entries',
    deletable: true,
    creatable: true,
    refs: [
      {
        field: 'mealTypeId',
        sql: 'SELECT 1 FROM meal_types WHERE id = ?1 AND (user_id IS NULL OR user_id = ?2) AND deleted_at IS NULL',
      },
      { field: 'userProductId', sql: OWNED('user_products') },
      {
        field: 'productId',
        sql: 'SELECT 1 FROM products WHERE id = ?1 AND deleted_at IS NULL AND ?2 IS NOT NULL',
      },
      {
        field: 'recipeId',
        sql: 'SELECT 1 FROM recipes WHERE id = ?1 AND (user_id IS NULL OR user_id = ?2) AND deleted_at IS NULL',
      },
    ],
    columns: [
      c('localDate', 'local_date'),
      c('mealTypeId', 'meal_type_id'),
      c('productId', 'product_id'),
      c('userProductId', 'user_product_id'),
      c('recipeId', 'recipe_id'),
      c('name', 'name'),
      c('amount', 'amount', 'num'),
      c('unit', 'unit'),
      c('calories', 'calories', 'num'),
      c('proteinG', 'protein_g', 'num'),
      c('fatG', 'fat_g', 'num'),
      c('carbsG', 'carbs_g', 'num'),
      c('fiberG', 'fiber_g', 'num'),
      c('sugarG', 'sugar_g', 'num'),
      c('saltG', 'salt_g', 'num'),
      c('saturatedFatG', 'saturated_fat_g', 'num'),
      c('source', 'source'),
      c('isEstimate', 'is_estimate', 'bool'),
      c('eatenAt', 'eaten_at'),
    ],
  },
  workout_sessions: {
    table: 'workout_sessions',
    deletable: true,
    creatable: true,
    refs: [
      {
        field: 'programDayId',
        sql: 'SELECT 1 FROM program_days d JOIN workout_programs p ON p.id = d.program_id WHERE d.id = ?1 AND (p.user_id IS NULL OR p.user_id = ?2) AND p.deleted_at IS NULL',
      },
    ],
    columns: [
      c('programDayId', 'program_day_id'),
      c('name', 'name'),
      c('status', 'status'),
      c('localDate', 'local_date'),
      c('startedAt', 'started_at'),
      c('finishedAt', 'finished_at'),
      c('pausedTotalMs', 'paused_total_ms', 'num'),
      c('perceivedDifficulty', 'perceived_difficulty', 'num'),
      c('bodyweightKg', 'bodyweight_kg', 'num'),
      c('notes', 'notes'),
    ],
  },
  workout_session_exercises: {
    table: 'workout_session_exercises',
    deletable: true,
    creatable: true,
    refs: [
      { field: 'sessionId', sql: OWNED('workout_sessions') },
      {
        field: 'exerciseId',
        sql: "SELECT 1 FROM exercises WHERE id = ?1 AND status <> 'draft' AND ?2 IS NOT NULL",
      },
      { field: 'userExerciseId', sql: OWNED('user_exercises') },
    ],
    columns: [
      c('sessionId', 'session_id'),
      c('exerciseId', 'exercise_id'),
      c('userExerciseId', 'user_exercise_id'),
      c('sortOrder', 'sort_order', 'num'),
      c('supersetGroup', 'superset_group', 'num'),
      c('repMin', 'rep_min', 'num'),
      c('repMax', 'rep_max', 'num'),
      c('restSec', 'rest_sec', 'num'),
      c('notes', 'notes'),
    ],
  },
  workout_sets: {
    table: 'workout_sets',
    deletable: true,
    creatable: true,
    refs: [{ field: 'sessionExerciseId', sql: OWNED('workout_session_exercises') }],
    columns: [
      c('sessionExerciseId', 'session_exercise_id'),
      c('setIndex', 'set_index', 'num'),
      c('setType', 'set_type'),
      c('loadType', 'load_type'),
      c('weightKg', 'weight_kg', 'num'),
      c('reps', 'reps', 'num'),
      c('durationSec', 'duration_sec', 'num'),
      c('distanceM', 'distance_m', 'num'),
      c('rpe', 'rpe', 'num'),
      c('rir', 'rir', 'num'),
      c('unilateral', 'unilateral', 'bool'),
      c('completed', 'completed', 'bool'),
      c('completedAt', 'completed_at'),
    ],
  },
  recovery_entries: {
    table: 'recovery_entries',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('localDate', 'local_date'),
      c('sleepQuality', 'sleep_quality', 'num'),
      c('fatigue', 'fatigue', 'num'),
      c('stress', 'stress', 'num'),
      c('soreness', 'soreness', 'num'),
      c('readiness', 'readiness', 'num'),
      c('notes', 'notes'),
      c('sleepMinutes', 'sleep_minutes', 'num'),
      c('steps', 'steps', 'num'),
      c('restingHeartRate', 'resting_heart_rate', 'num'),
      c('dataSources', 'data_sources_json', 'json'),
    ],
  },
  supplement_entries: {
    table: 'supplement_entries',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('name', 'name'),
      c('dosage', 'dosage'),
      c('takenAt', 'taken_at'),
      c('localDate', 'local_date'),
    ],
  },
  planned_events: {
    table: 'planned_events',
    deletable: true,
    creatable: true,
    refs: [],
    columns: [
      c('kind', 'kind'),
      c('title', 'title'),
      c('localDate', 'local_date'),
      c('localTime', 'local_time'),
      c('durationMin', 'duration_min', 'num'),
      c('remindBeforeMin', 'remind_before_min', 'num'),
      c('programDayId', 'program_day_id'),
      c('notes', 'notes'),
      c('completedAt', 'completed_at'),
    ],
  },
};

export function toColumnValue(kind: ColumnKind, value: unknown): string | number | null {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case 'bool':
      return value ? 1 : 0;
    case 'json':
      return JSON.stringify(value);
    case 'num':
      return typeof value === 'number' ? value : Number(value);
    case 'text':
      return String(value);
  }
}

export function fromColumnValue(kind: ColumnKind, value: unknown): unknown {
  if (value === null || value === undefined) return null;
  switch (kind) {
    case 'bool':
      return value === 1 || value === true;
    case 'json':
      try {
        return JSON.parse(String(value));
      } catch {
        return null;
      }
    case 'num':
      return Number(value);
    case 'text':
      return String(value);
  }
}

export function rowToData(def: EntityDef, row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const col of def.columns) out[col.field] = fromColumnValue(col.kind, row[col.column]);
  return out;
}
