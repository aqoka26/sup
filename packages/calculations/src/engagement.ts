import type { SetType } from '@volt/types';
import { round } from './energy';
import { addDays } from './time';

// ───────────────────────── Карта мышечной нагрузки ─────────────────────────

export type MuscleLoadLevel = 'none' | 'moderate' | 'high' | 'veryHigh';
export type MuscleMapPeriod = 'day' | 'week' | 'month';

export interface MuscleSet {
  localDate: string;
  exerciseId: string;
  primaryMuscleId: string;
  secondaryMuscleIds: readonly string[];
  setType: SetType;
  completed: boolean;
  rpe: number | null;
}

export interface MuscleLoad {
  muscleId: string;
  /** Рабочие подходы, где мышца основная. */
  primarySets: number;
  /** Рабочие подходы, где мышца вспомогательная. */
  secondarySets: number;
  /** Взвешенный объём: основная × 1, вспомогательная × 0.5, с поправкой на RPE. */
  effectiveSets: number;
  level: MuscleLoadLevel;
  exerciseIds: string[];
}

export const PERIOD_LENGTH_DAYS: Record<MuscleMapPeriod, number> = { day: 1, week: 7, month: 30 };

/**
 * Пороги уровня по взвешенным подходам. Для месяца используется среднее за неделю.
 * Ориентиры: ~10–20 рабочих подходов на мышцу в неделю — типичный рабочий объём.
 */
const THRESHOLDS: Record<'day' | 'week', { high: number; veryHigh: number }> = {
  day: { high: 5, veryHigh: 9 },
  week: { high: 10, veryHigh: 20 },
};

/** Поправка на субъективную интенсивность: лёгкие подходы весят меньше, отказные — больше. */
export function intensityFactor(rpe: number | null): number {
  if (rpe === null || !Number.isFinite(rpe)) return 1;
  if (rpe <= 6) return 0.75;
  if (rpe >= 9) return 1.1;
  return 1;
}

export function loadLevel(effectiveSets: number, period: MuscleMapPeriod): MuscleLoadLevel {
  if (effectiveSets <= 0) return 'none';
  const v = period === 'month' ? (effectiveSets * 7) / PERIOD_LENGTH_DAYS.month : effectiveSets;
  const t = THRESHOLDS[period === 'day' ? 'day' : 'week'];
  if (v > t.veryHigh) return 'veryHigh';
  if (v >= t.high) return 'high';
  return 'moderate';
}

/**
 * Зарегистрированная нагрузка на мышцы за период, заканчивающийся `today`.
 * Это сводка записанного объёма, а не измерение восстановления или повреждения мышц.
 */
export function muscleLoad(
  sets: readonly MuscleSet[],
  period: MuscleMapPeriod,
  today: string,
): Map<string, MuscleLoad> {
  const from = addDays(today, -(PERIOD_LENGTH_DAYS[period] - 1));
  const out = new Map<string, MuscleLoad>();
  const get = (id: string) => {
    let m = out.get(id);
    if (!m) {
      m = {
        muscleId: id,
        primarySets: 0,
        secondarySets: 0,
        effectiveSets: 0,
        level: 'none',
        exerciseIds: [],
      };
      out.set(id, m);
    }
    return m;
  };
  for (const s of sets) {
    if (!s.completed || s.setType === 'warmup' || s.localDate < from || s.localDate > today)
      continue;
    const f = intensityFactor(s.rpe);
    const p = get(s.primaryMuscleId);
    p.primarySets += 1;
    p.effectiveSets += f;
    if (!p.exerciseIds.includes(s.exerciseId)) p.exerciseIds.push(s.exerciseId);
    for (const id of new Set(s.secondaryMuscleIds)) {
      if (id === s.primaryMuscleId) continue;
      const m = get(id);
      m.secondarySets += 1;
      m.effectiveSets += 0.5 * f;
      if (!m.exerciseIds.includes(s.exerciseId)) m.exerciseIds.push(s.exerciseId);
    }
  }
  for (const m of out.values()) {
    m.effectiveSets = round(m.effectiveSets, 2);
    m.level = loadLevel(m.effectiveSets, period);
  }
  return out;
}

// ───────────────────────── Серии и календарь активности ─────────────────────────

/** Текущая и лучшая серия подряд идущих дней. Серия не обнуляется, если сегодня ещё нет записи. */
export function dayStreak(
  activeDates: readonly string[],
  today: string,
): { current: number; best: number } {
  const days = [...new Set(activeDates)].filter((d) => d <= today).sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of days) {
    run = prev !== null && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }
  const set = new Set(days);
  let current = 0;
  let cursor = set.has(today) ? today : addDays(today, -1);
  while (set.has(cursor)) {
    current += 1;
    cursor = addDays(cursor, -1);
  }
  return { current, best };
}

/** Понедельник недели, к которой относится дата (ISO-неделя). */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 — воскресенье
  return addDays(date, -((dow + 6) % 7));
}

/**
 * Серия «регулярных» недель: недели подряд, в которых было не меньше `perWeek` тренировок.
 * Текущая неделя засчитывается, если цель уже выполнена; иначе серия считается по прошлым неделям
 * (пропуск ещё не наступил — без наказаний).
 */
export function weeklyStreak(
  workoutDates: readonly string[],
  perWeek: number,
  today: string,
): { current: number; best: number } {
  const counts = new Map<string, number>();
  for (const d of workoutDates) {
    if (d > today) continue;
    const w = weekStart(d);
    counts.set(w, (counts.get(w) ?? 0) + 1);
  }
  const ok = (w: string) => (counts.get(w) ?? 0) >= Math.max(1, perWeek);
  const weeks = [...counts.keys()].filter(ok).sort();
  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const w of weeks) {
    run = prev !== null && addDays(prev, 7) === w ? run + 1 : 1;
    best = Math.max(best, run);
    prev = w;
  }
  const thisWeek = weekStart(today);
  let cursor = ok(thisWeek) ? thisWeek : addDays(thisWeek, -7);
  let current = 0;
  while (ok(cursor)) {
    current += 1;
    cursor = addDays(cursor, -7);
  }
  return { current, best };
}

// ───────────────────────── Достижения ─────────────────────────

export type AchievementCategory =
  'training' | 'consistency' | 'program' | 'records' | 'diary' | 'habits' | 'mastery' | 'goals';

export interface AchievementStats {
  completedWorkouts: number;
  /** Лучшая серия недель с ≥ целевым числом тренировок. */
  bestWeeklyStreak: number;
  completedProgramDays: number;
  /** Число побитых личных рекордов (фактический 1ПМ или оценка). */
  personalRecords: number;
  /** Дни с записями в дневнике питания. */
  foodLoggedDays: number;
  /** Лучшая серия дней с записью воды. */
  bestWaterStreak: number;
  /** Дни с записью восстановления (сон/самочувствие). */
  recoveryDays: number;
  measurements: number;
  /** Упражнения, выполненные хотя бы в 5 тренировках. */
  masteredExercises: number;
  /** Достигнут желаемый вес (по последнему замеру), если цель задана. */
  targetWeightReached: boolean;
}

export interface AchievementDef {
  id: string;
  category: AchievementCategory;
  title: string;
  description: string;
  /** Метрика и порог: достижение открыто, когда stats[metric] ≥ threshold. */
  metric: keyof AchievementStats;
  threshold: number;
}

/**
 * Достижения поощряют регулярность и ведение дневника. Здесь нет наград за быстрое
 * снижение веса, голодание, количество тренировок подряд без отдыха или «терпение боли»;
 * пропуски не наказываются (серии по неделям, а не по дням).
 */
export const ACHIEVEMENTS: readonly AchievementDef[] = [
  {
    id: 'first_workout',
    category: 'training',
    title: 'Первая тренировка',
    description: 'Заверши первую тренировку',
    metric: 'completedWorkouts',
    threshold: 1,
  },
  {
    id: 'workouts_10',
    category: 'training',
    title: 'Десятка',
    description: 'Заверши 10 тренировок',
    metric: 'completedWorkouts',
    threshold: 10,
  },
  {
    id: 'workouts_50',
    category: 'training',
    title: 'Полсотни',
    description: 'Заверши 50 тренировок',
    metric: 'completedWorkouts',
    threshold: 50,
  },
  {
    id: 'workouts_100',
    category: 'training',
    title: 'Сотня',
    description: 'Заверши 100 тренировок',
    metric: 'completedWorkouts',
    threshold: 100,
  },
  {
    id: 'regular_2w',
    category: 'consistency',
    title: 'Ритм',
    description: '2 недели подряд с запланированным числом тренировок',
    metric: 'bestWeeklyStreak',
    threshold: 2,
  },
  {
    id: 'regular_4w',
    category: 'consistency',
    title: 'Привычка',
    description: '4 недели подряд с запланированным числом тренировок',
    metric: 'bestWeeklyStreak',
    threshold: 4,
  },
  {
    id: 'regular_12w',
    category: 'consistency',
    title: 'Образ жизни',
    description: '12 недель подряд с запланированным числом тренировок',
    metric: 'bestWeeklyStreak',
    threshold: 12,
  },
  {
    id: 'program_week',
    category: 'program',
    title: 'По плану',
    description: 'Выполни 3 дня программы',
    metric: 'completedProgramDays',
    threshold: 3,
  },
  {
    id: 'program_month',
    category: 'program',
    title: 'Программа в деле',
    description: 'Выполни 12 дней программы',
    metric: 'completedProgramDays',
    threshold: 12,
  },
  {
    id: 'first_pr',
    category: 'records',
    title: 'Новый рекорд',
    description: 'Установи первый личный рекорд',
    metric: 'personalRecords',
    threshold: 1,
  },
  {
    id: 'pr_10',
    category: 'records',
    title: 'Рекордсмен',
    description: 'Установи 10 личных рекордов',
    metric: 'personalRecords',
    threshold: 10,
  },
  {
    id: 'diary_7',
    category: 'diary',
    title: 'Неделя дневника',
    description: 'Записывай питание 7 дней',
    metric: 'foodLoggedDays',
    threshold: 7,
  },
  {
    id: 'diary_30',
    category: 'diary',
    title: 'Месяц дневника',
    description: 'Записывай питание 30 дней',
    metric: 'foodLoggedDays',
    threshold: 30,
  },
  {
    id: 'water_7',
    category: 'habits',
    title: 'Водный баланс',
    description: 'Отмечай воду 7 дней подряд',
    metric: 'bestWaterStreak',
    threshold: 7,
  },
  {
    id: 'recovery_7',
    category: 'habits',
    title: 'Слушаю себя',
    description: 'Отметь сон и самочувствие 7 раз',
    metric: 'recoveryDays',
    threshold: 7,
  },
  {
    id: 'measure_4',
    category: 'habits',
    title: 'Под контролем',
    description: 'Сделай 4 замера тела',
    metric: 'measurements',
    threshold: 4,
  },
  {
    id: 'mastery_1',
    category: 'mastery',
    title: 'Техника',
    description: 'Выполни одно упражнение в 5 тренировках',
    metric: 'masteredExercises',
    threshold: 1,
  },
  {
    id: 'mastery_10',
    category: 'mastery',
    title: 'Арсенал',
    description: 'Освой 10 упражнений (по 5 тренировок каждое)',
    metric: 'masteredExercises',
    threshold: 10,
  },
  {
    id: 'target_weight',
    category: 'goals',
    title: 'Цель достигнута',
    description: 'Достигни желаемого веса из профиля',
    metric: 'targetWeightReached',
    threshold: 1,
  },
];

export interface AchievementProgress {
  def: AchievementDef;
  unlocked: boolean;
  /** Текущее значение метрики (для прогресс-бара). */
  value: number;
}

export function evaluateAchievements(stats: AchievementStats): AchievementProgress[] {
  return ACHIEVEMENTS.map((def) => {
    const raw = stats[def.metric];
    const value = typeof raw === 'boolean' ? (raw ? 1 : 0) : raw;
    return { def, value, unlocked: value >= def.threshold };
  });
}

/**
 * Желаемый вес достигнут: при снижении — вес не выше цели, при наборе — не ниже.
 * Направление определяется по стартовому весу.
 */
export function targetWeightReached(
  startKg: number | null,
  currentKg: number | null,
  targetKg: number | null,
): boolean {
  if (startKg === null || currentKg === null || targetKg === null) return false;
  if (Math.abs(startKg - targetKg) < 0.5) return false;
  return startKg > targetKg ? currentKg <= targetKg : currentKg >= targetKg;
}
