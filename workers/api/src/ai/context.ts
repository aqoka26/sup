import { addDays, ageFromBirthDate, round, toLocalDate } from '@volt/calculations';

/**
 * Проверенный контекст пользователя для Gemini (раздел 15/24 спецификации). Берётся только из
 * синхронизированных данных в D1. Отсутствующие значения — null («неизвестно»), не ноль.
 * Подробности (история, замеры, восстановление) модель получает инструментами по запросу.
 */
export interface CoachContext {
  today: string;
  time_zone: string;
  user_biometrics: {
    age_years: number | null;
    sex_for_bmr: string | null;
    height_cm: number | null;
    weight_kg: number | null;
    weight_source: 'measurement' | 'profile' | null;
  };
  user_goal: { type: string | null; target_weight_kg: number | null };
  target_macros: Macros | null;
  consumed_today: Macros & { entries: number; partial: boolean };
  remaining_macros: Macros | null;
  experience_level: string | null;
  training_environment: string | null;
  training_days_per_week: number | null;
  session_duration_min: number | null;
  equipment: string[];
  injuries: string[];
  allergies: string[];
  food_preferences: string[];
  dietary_restrictions: string[];
  workout_history: { date: string; name: string; working_sets: number }[];
  recovery_data: { date: string; sleep_minutes: number | null; readiness: number | null }[];
  personal_memory: { category: string; content: string }[];
  /** События календаря на сегодня и 7 дней вперёд. Остальное — инструментом get_calendar. */
  upcoming_events: {
    id: string;
    date: string;
    time: string | null;
    kind: string;
    title: string;
    done: boolean;
  }[];
}

interface Macros {
  calories: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
}

interface ProfileRow {
  birth_date: string | null;
  bmr_sex: string | null;
  height_cm: number | null;
  current_weight_kg: number | null;
  target_weight_kg: number | null;
  experience_level: string | null;
  training_location: string | null;
  training_days_per_week: number | null;
  session_duration_min: number | null;
  equipment_json: string;
  food_preferences_json: string;
  allergies_json: string;
  dietary_restrictions_json: string;
  injuries_json: string;
  timezone: string;
}

const list = (json: string | null | undefined): string[] => {
  try {
    const v = JSON.parse(json ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 30) : [];
  } catch {
    return [];
  }
};

export async function userTimeZone(db: D1Database, userId: string): Promise<string> {
  const p = await db
    .prepare('SELECT timezone FROM profiles WHERE user_id = ?')
    .bind(userId)
    .first<{ timezone: string }>();
  return p?.timezone || 'UTC';
}

export async function buildCoachContext(
  db: D1Database,
  userId: string,
  now: Date,
  memoryEnabled: boolean,
  healthDataEnabled: boolean,
): Promise<CoachContext> {
  const p = await db
    .prepare('SELECT * FROM profiles WHERE user_id = ? AND deleted_at IS NULL')
    .bind(userId)
    .first<ProfileRow>();
  const tz = p?.timezone || 'UTC';
  const today = toLocalDate(now, tz);

  const [goal, eaten, weight, workouts, recovery, memory, events] = await Promise.all([
    db
      .prepare(
        `SELECT goal_type, calories, protein_g, fat_g, carbs_g FROM user_goals
         WHERE user_id = ? AND is_active = 1 AND deleted_at IS NULL ORDER BY started_at DESC LIMIT 1`,
      )
      .bind(userId)
      .first<{
        goal_type: string;
        calories: number;
        protein_g: number;
        fat_g: number;
        carbs_g: number;
      }>(),
    db
      .prepare(
        `SELECT count(*) AS n, sum(calories) AS cal, count(calories) AS ncal, sum(protein_g) AS p,
                count(protein_g) AS np, sum(fat_g) AS f, count(fat_g) AS nf, sum(carbs_g) AS c, count(carbs_g) AS nc
         FROM food_entries WHERE user_id = ? AND local_date = ? AND deleted_at IS NULL`,
      )
      .bind(userId, today)
      .first<{
        n: number;
        cal: number | null;
        ncal: number;
        p: number | null;
        np: number;
        f: number | null;
        nf: number;
        c: number | null;
        nc: number;
      }>(),
    db
      .prepare(
        `SELECT v.value, v.unit FROM body_measurement_values v
         JOIN body_measurements m ON m.id = v.measurement_id
         WHERE m.user_id = ? AND m.deleted_at IS NULL AND v.metric = 'weight'
         ORDER BY m.measured_at DESC LIMIT 1`,
      )
      .bind(userId)
      .first<{ value: number; unit: string }>(),
    db
      .prepare(
        `SELECT w.local_date AS date, w.name,
                (SELECT count(*) FROM workout_sets s JOIN workout_session_exercises e ON e.id = s.session_exercise_id
                 WHERE e.session_id = w.id AND s.deleted_at IS NULL AND e.deleted_at IS NULL
                   AND s.completed = 1 AND s.set_type <> 'warmup') AS working_sets
         FROM workout_sessions w WHERE w.user_id = ? AND w.deleted_at IS NULL AND w.status = 'completed'
         ORDER BY w.started_at DESC LIMIT 5`,
      )
      .bind(userId)
      .all<{ date: string; name: string; working_sets: number }>(),
    healthDataEnabled
      ? db
          .prepare(
            `SELECT local_date AS date, sleep_minutes, readiness FROM recovery_entries
             WHERE user_id = ? AND deleted_at IS NULL AND local_date >= ? ORDER BY local_date DESC LIMIT 3`,
          )
          .bind(userId, addDays(today, -3))
          .all<{ date: string; sleep_minutes: number | null; readiness: number | null }>()
      : Promise.resolve({
          results: [] as { date: string; sleep_minutes: number | null; readiness: number | null }[],
        }),
    memoryEnabled
      ? db
          .prepare(
            `SELECT category, content FROM ai_memory WHERE user_id = ? AND deleted_at IS NULL
             ORDER BY updated_at DESC LIMIT 40`,
          )
          .bind(userId)
          .all<{ category: string; content: string }>()
      : Promise.resolve({ results: [] as { category: string; content: string }[] }),
    db
      .prepare(
        `SELECT id, local_date AS date, local_time AS time, kind, title, completed_at FROM planned_events
         WHERE user_id = ? AND deleted_at IS NULL AND local_date BETWEEN ? AND ?
         ORDER BY local_date, coalesce(local_time, '') LIMIT 40`,
      )
      .bind(userId, today, addDays(today, 7))
      .all<{
        id: string;
        date: string;
        time: string | null;
        kind: string;
        title: string;
        completed_at: string | null;
      }>(),
  ]);

  const kg = weight
    ? weight.unit === 'lb'
      ? round(weight.value * 0.45359237, 1)
      : weight.value
    : null;
  const sum = (v: number | null | undefined) => round(v ?? 0, 0);
  const n = eaten?.n ?? 0;
  const consumed = {
    entries: n,
    /** Есть записи с неизвестными калориями или БЖУ — суммы занижены. */
    partial:
      n > 0 && Math.min(eaten?.ncal ?? 0, eaten?.np ?? 0, eaten?.nf ?? 0, eaten?.nc ?? 0) < n,
    calories: sum(eaten?.cal),
    protein_g: sum(eaten?.p),
    fat_g: sum(eaten?.f),
    carbs_g: sum(eaten?.c),
  };
  const target: Macros | null = goal
    ? {
        calories: goal.calories,
        protein_g: goal.protein_g,
        fat_g: goal.fat_g,
        carbs_g: goal.carbs_g,
      }
    : null;
  const remaining = (t: number | null, c: number | null) =>
    t === null || c === null ? null : t - c;

  return {
    today,
    time_zone: tz,
    user_biometrics: {
      age_years: p?.birth_date ? ageFromBirthDate(p.birth_date, today) : null,
      sex_for_bmr: p?.bmr_sex ?? null,
      height_cm: p?.height_cm ?? null,
      weight_kg: kg ?? p?.current_weight_kg ?? null,
      weight_source: kg !== null ? 'measurement' : p?.current_weight_kg != null ? 'profile' : null,
    },
    user_goal: { type: goal?.goal_type ?? null, target_weight_kg: p?.target_weight_kg ?? null },
    target_macros: target,
    consumed_today: consumed,
    remaining_macros: target
      ? {
          calories: remaining(target.calories, consumed.calories),
          protein_g: remaining(target.protein_g, consumed.protein_g),
          fat_g: remaining(target.fat_g, consumed.fat_g),
          carbs_g: remaining(target.carbs_g, consumed.carbs_g),
        }
      : null,
    experience_level: p?.experience_level ?? null,
    training_environment: p?.training_location ?? null,
    training_days_per_week: p?.training_days_per_week ?? null,
    session_duration_min: p?.session_duration_min ?? null,
    equipment: list(p?.equipment_json),
    injuries: list(p?.injuries_json),
    allergies: list(p?.allergies_json),
    food_preferences: list(p?.food_preferences_json),
    dietary_restrictions: list(p?.dietary_restrictions_json),
    workout_history: workouts.results,
    recovery_data: recovery.results,
    personal_memory: memory.results,
    upcoming_events: events.results.map((e) => ({
      id: e.id,
      date: e.date,
      time: e.time,
      kind: e.kind,
      title: e.title,
      done: e.completed_at !== null,
    })),
  };
}
