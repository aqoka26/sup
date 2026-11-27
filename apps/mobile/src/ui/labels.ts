import type {
  ActivityLevel,
  BmrSex,
  ExperienceLevel,
  GoalType,
  TrainingLocation,
} from '@volt/types';
import type { GoalCaloriesNote } from '@volt/calculations';

export const GOAL_LABELS: Record<GoalType, string> = {
  muscle_gain: 'Набор мышечной массы',
  fat_loss: 'Снижение жировой массы',
  recomposition: 'Рекомпозиция',
  maintenance: 'Поддержание веса',
  strength: 'Увеличение силы',
  endurance: 'Выносливость',
  general_health: 'Общее здоровье',
};

export const ACTIVITY_LABELS: Record<ActivityLevel, string> = {
  minimal: 'Минимальная (сидячая работа)',
  light: 'Лёгкая (1–3 тренировки)',
  moderate: 'Средняя (3–5 тренировок)',
  high: 'Высокая (6–7 тренировок)',
  very_high: 'Очень высокая (физический труд)',
};

export const EXPERIENCE_LABELS: Record<ExperienceLevel, string> = {
  beginner: 'Новичок',
  intermediate: 'Средний',
  advanced: 'Опытный',
};

export const LOCATION_LABELS: Record<TrainingLocation, string> = {
  home: 'Дома',
  gym: 'В зале',
  outdoor: 'На улице',
  mixed: 'По-разному',
};

export const SEX_LABELS: Record<BmrSex, string> = {
  male: 'Мужской',
  female: 'Женский',
};

export const EQUIPMENT_OPTIONS = [
  'Без оборудования',
  'Гантели',
  'Штанга',
  'Гиря',
  'Турник',
  'Брусья',
  'Резинки',
  'Тренажёры',
  'Скамья',
  'Кардиотренажёр',
] as const;

export const PLAN_NOTE_TEXT: Record<GoalCaloriesNote, string> = {
  minor_no_deficit_or_surplus:
    'До 18 лет дефицит и профицит калорий не назначаются — норма равна расходу энергии.',
  underweight_no_deficit: 'При ИМТ ниже 18,5 дефицит калорий не назначается.',
  deficit_contraindicated: 'Указаны противопоказания — дефицит калорий не назначается.',
  estimate_only: 'Это стартовая оценка по формуле, её уточнят реальные данные о весе и питании.',
};

export function options<T extends string>(labels: Record<T, string>) {
  return (Object.keys(labels) as T[]).map((value) => ({ value, label: labels[value] }));
}

const dateFmt = new Intl.DateTimeFormat('ru-RU', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
export function formatToday(d: Date): string {
  const s = dateFmt.format(d);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function greeting(d: Date): string {
  const h = d.getHours();
  if (h < 5) return 'Доброй ночи';
  if (h < 12) return 'Доброе утро';
  if (h < 18) return 'Добрый день';
  return 'Добрый вечер';
}

export const PROGRESSION_TEXT: Record<string, string> = {
  all_sets_top_of_range_with_reserve:
    'Все подходы на верхней границе с запасом — можно добавить вес',
  within_range: 'В диапазоне — добавь повтор',
  below_range: 'Ниже диапазона — оставь вес',
  repeated_failures: 'Несколько неудачных тренировок подряд — снизь вес',
  poor_form: 'Были проблемы с техникой — оставь вес',
  low_recovery: 'Плохое восстановление — оставь вес',
  too_hard: 'Было слишком тяжело — оставь вес',
  no_data: 'Нет данных прошлой тренировки',
};

export const DIFFICULTY_LABELS = {
  beginner: 'Новичок',
  intermediate: 'Средний',
  advanced: 'Опытный',
} as const;

export const MATCH_REASON_TEXT: Record<string, string> = {
  location_match: 'подходит по месту',
  location_mismatch: 'другое место тренировок',
  days_match: 'столько дней, сколько ты указал',
  days_close: 'меньше дней, чем ты указал',
  days_too_many: 'больше дней, чем ты указал',
  level_match: 'твой уровень',
  level_too_hard: 'сложнее твоего уровня',
  level_easier: 'проще твоего уровня',
  goal_match: 'подходит под цель',
};

export function formatSetTarget(
  tracking: 'reps' | 'time' | 'cardio',
  repMin: number | null,
  repMax: number | null,
): string {
  if (tracking === 'time')
    return `${repMin ?? '—'}${repMax && repMax !== repMin ? `–${repMax}` : ''} сек`;
  if (tracking === 'cardio')
    return `${repMin ?? '—'}${repMax && repMax !== repMin ? `–${repMax}` : ''} мин`;
  return `${repMin ?? '—'}${repMax && repMax !== repMin ? `–${repMax}` : ''} повт.`;
}
