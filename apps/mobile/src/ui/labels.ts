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
