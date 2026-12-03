import type {
  ActivityLevel,
  AllergenCode,
  BmrSex,
  ExperienceLevel,
  GoalType,
  ProductCategory,
  RecipeTag,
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

// ───────────────────────── Питание ─────────────────────────

export const ALLERGEN_LABELS: Record<AllergenCode, string> = {
  gluten: 'Глютен',
  milk: 'Молоко',
  eggs: 'Яйца',
  fish: 'Рыба',
  crustaceans: 'Ракообразные',
  molluscs: 'Моллюски',
  nuts: 'Орехи',
  peanuts: 'Арахис',
  soy: 'Соя',
  sesame: 'Кунжут',
  celery: 'Сельдерей',
  mustard: 'Горчица',
};

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  grains: 'Крупы и хлеб',
  legumes: 'Бобовые',
  dairy: 'Молочное',
  eggs: 'Яйца',
  meat: 'Мясо и птица',
  fish: 'Рыба',
  vegetables: 'Овощи',
  fruits: 'Фрукты и ягоды',
  nuts: 'Орехи и семена',
  fats: 'Масла',
  condiments: 'Соусы',
  sweets: 'Сладкое',
  drinks: 'Напитки',
};

export const RECIPE_TAG_LABELS: Record<RecipeTag, string> = {
  breakfast: 'Завтрак',
  lunch: 'Обед',
  dinner: 'Ужин',
  snack: 'Перекус',
  dessert: 'Десерт',
  budget: 'Бюджетно',
  high_protein: 'Много белка',
  quick: 'До 15 минут',
  vegetarian: 'Вегетарианское',
  fat_loss: 'Для снижения веса',
  mass_gain: 'Для набора массы',
};

export const RECIPE_DIFFICULTY_LABELS = {
  easy: 'Просто',
  medium: 'Средне',
  hard: 'Сложно',
} as const;

export function unitLabel(
  unit: 'g' | 'ml' | 'serving' | 'kcal_quick',
  servingLabel?: string | null,
) {
  if (unit === 'g') return 'г';
  if (unit === 'ml') return 'мл';
  if (unit === 'kcal_quick') return 'ккал';
  return servingLabel ?? 'порц.';
}

/** Значение нутриента для показа: неизвестное — «—», а не ноль. */
export function fmt(v: number | null | undefined, digits = 1): string {
  if (v === null || v === undefined) return '—';
  return digits === 0
    ? String(Math.round(v))
    : String(Math.round(v * 10 ** digits) / 10 ** digits).replace('.', ',');
}

export const SOURCE_LABELS = {
  catalog: 'Каталог VOLT FIT (справочные значения)',
  open_food_facts: 'Open Food Facts',
  user: 'Мой продукт',
  recipe: 'Рецепт',
} as const;

/** Атрибуция, которую требует лицензия ODbL для данных Open Food Facts. */
export const OFF_ATTRIBUTION =
  'Данные о товаре: Open Food Facts (openfoodfacts.org), лицензия ODbL. Значения могут быть неполными — проверь по упаковке.';

// ───────────────────────── Прогресс ─────────────────────────

export const MEASUREMENT_LABELS = {
  weight: 'Вес',
  body_fat_percent: 'Процент жира',
  chest: 'Грудь',
  waist: 'Талия',
  hips: 'Бёдра',
  neck: 'Шея',
  shoulders: 'Плечи',
  biceps: 'Бицепс',
  forearm: 'Предплечье',
  quadriceps: 'Квадрицепс',
  calf: 'Икры',
} as const;

export const SIDE_LABELS = { none: '', left: 'слева', right: 'справа' } as const;

export const BODY_FAT_METHOD_LABELS = {
  bia_scale: 'Умные весы (биоимпеданс)',
  calipers: 'Калипер',
  dexa: 'DEXA',
  navy_formula: 'Формула ВМС США',
  visual_estimate: 'Визуальная оценка',
  other: 'Другое',
} as const;

export const POSE_LABELS = { front: 'Спереди', side: 'Сбоку', back: 'Сзади' } as const;

export const PERIOD_LABELS = {
  week: 'Неделя',
  month: 'Месяц',
  '3m': '3 мес.',
  '6m': 'Полгода',
  year: 'Год',
  all: 'Всё время',
} as const;

export const DAILY_METRIC_LABELS = {
  calories: { label: 'Калории', unit: 'ккал', digits: 0 },
  protein: { label: 'Белок', unit: 'г', digits: 0 },
  water: { label: 'Вода', unit: 'мл', digits: 0 },
  tonnage: { label: 'Тоннаж', unit: 'кг', digits: 0 },
  sets: { label: 'Рабочие подходы', unit: '', digits: 0 },
  workout_minutes: { label: 'Активность (тренировки)', unit: 'мин', digits: 0 },
  steps: { label: 'Шаги', unit: '', digits: 0 },
  sleep_hours: { label: 'Сон', unit: 'ч', digits: 1 },
} as const;

export const HEALTH_TYPE_LABELS = {
  steps: 'Шаги',
  sleep: 'Сон',
  resting_heart_rate: 'Пульс в покое',
  heart_rate: 'Пульс с часов',
  weight: 'Вес',
  body_fat: '% жира',
  hydration: 'Вода',
  nutrition: 'Питание',
} as const;

export const RECOVERY_SCORE_LABELS = {
  sleepQuality: { label: 'Качество сна', low: 'плохо', high: 'отлично' },
  fatigue: { label: 'Усталость', low: 'нет', high: 'сильная' },
  stress: { label: 'Стресс', low: 'нет', high: 'сильный' },
  soreness: { label: 'Болезненность мышц', low: 'нет', high: 'сильная' },
  readiness: { label: 'Готовность к тренировке', low: 'низкая', high: 'высокая' },
} as const;

export function measurementUnit(metric: keyof typeof MEASUREMENT_LABELS): string {
  return metric === 'weight' ? 'кг' : metric === 'body_fat_percent' ? '%' : 'см';
}

export const MUSCLE_LOAD_LABELS = {
  none: 'Нет нагрузки',
  moderate: 'Умеренная',
  high: 'Высокая',
  veryHigh: 'Очень высокая',
} as const;

export const MUSCLE_PERIOD_LABELS = { day: 'Сегодня', week: '7 дней', month: '30 дней' } as const;

export const BODY_FIGURE_LABELS = { male: 'Мужская фигура', female: 'Женская фигура' } as const;

export const REMINDER_CATEGORY_LABELS = {
  workout: 'Тренировки',
  water: 'Вода',
  measurements: 'Замеры',
  rest_timer: 'Окончание отдыха',
  meals: 'Питание по плану',
  weekly_report: 'Итоги недели',
  custom: 'Мои события',
  achievements: 'Достижения',
} as const;

export const WEEKDAY_SHORT = {
  '1': 'Пн',
  '2': 'Вт',
  '3': 'Ср',
  '4': 'Чт',
  '5': 'Пт',
  '6': 'Сб',
  '7': 'Вс',
} as const;

export const PLANNED_KIND_LABELS = {
  workout: 'Тренировка',
  meal: 'Приём пищи',
  measurement: 'Замер',
  sleep: 'Сон',
  recovery: 'Восстановление',
  custom: 'Своё событие',
} as const;

export const ACHIEVEMENT_CATEGORY_LABELS = {
  training: 'Тренировки',
  consistency: 'Регулярность',
  program: 'Программа',
  records: 'Рекорды',
  diary: 'Дневник питания',
  habits: 'Полезные привычки',
  mastery: 'Освоение упражнений',
  goals: 'Цели',
} as const;
