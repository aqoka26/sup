/**
 * Детерминированные проверки результатов ИИ-генераторов: какое оборудование доступно,
 * суммы КБЖУ меню и список покупок считаются здесь, а не моделью.
 */

/** Подписи оборудования из анкеты → идентификаторы справочника `equipment`. */
export const EQUIPMENT_LABEL_IDS: Readonly<Record<string, readonly string[]>> = {
  'Без оборудования': ['none'],
  Гантели: ['dumbbell'],
  Штанга: ['barbell', 'ez_bar'],
  Гиря: ['kettlebell'],
  Турник: ['pull_up_bar'],
  Брусья: ['dip_bars'],
  Резинки: ['resistance_band'],
  Тренажёры: ['machine', 'cable', 'smith_machine'],
  Скамья: ['bench'],
  Кардиотренажёр: ['treadmill', 'bike', 'rower'],
};

/**
 * Доступное оборудование. null — без ограничений (зал или анкета не заполнена).
 * Упражнения с собственным весом доступны всегда.
 */
export function availableEquipment(
  location: string | null,
  labels: readonly string[],
): Set<string> | null {
  if (location === 'gym' || labels.length === 0) return null;
  const ids = new Set<string>(['none']);
  for (const l of labels) for (const id of EQUIPMENT_LABEL_IDS[l] ?? [l]) ids.add(id);
  return ids;
}

export function exerciseFits(
  exerciseEquipment: readonly string[],
  available: Set<string> | null,
): boolean {
  if (available === null) return true;
  return exerciseEquipment.every((e) => available.has(e));
}

export interface MacroValues {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export function sumMacros(items: readonly MacroValues[]): MacroValues {
  const t = items.reduce(
    (a, m) => ({
      calories: a.calories + m.calories,
      proteinG: a.proteinG + m.proteinG,
      fatG: a.fatG + m.fatG,
      carbsG: a.carbsG + m.carbsG,
    }),
    { calories: 0, proteinG: 0, fatG: 0, carbsG: 0 },
  );
  return {
    calories: Math.round(t.calories),
    proteinG: r1(t.proteinG),
    fatG: r1(t.fatG),
    carbsG: r1(t.carbsG),
  };
}

/** Отклонение от нормы в долях: 0.08 = на 8% больше нормы. */
export const deviation = (actual: number, target: number) =>
  target > 0 ? (actual - target) / target : 0;

/** Список покупок: одинаковые ингредиенты (без учёта регистра и пробелов) суммируются. */
export function shoppingList(
  ingredients: readonly { name: string; grams: number }[],
): { name: string; grams: number }[] {
  const by = new Map<string, { name: string; grams: number }>();
  for (const i of ingredients) {
    const key = i.name.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key || !(i.grams > 0)) continue;
    const cur = by.get(key);
    if (cur) cur.grams += i.grams;
    else by.set(key, { name: i.name.trim(), grams: i.grams });
  }
  return [...by.values()]
    .map((x) => ({ ...x, grams: Math.round(x.grams) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
