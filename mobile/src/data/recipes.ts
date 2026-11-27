import type { Macros } from '@/lib/nutrition';

export type RecipeTag = 'bulk' | 'cut' | 'high_protein' | 'quick';

export const RECIPE_FILTERS: { id: RecipeTag | 'all'; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'bulk', label: 'Набор массы' },
  { id: 'cut', label: 'Сушка' },
  { id: 'high_protein', label: 'Высокий белок' },
  { id: 'quick', label: 'До 15 минут' },
];

export interface Recipe {
  id: string;
  title: string;
  emoji: string;
  tags: RecipeTag[];
  timeMin: number;
  /** One serving weight, grams. */
  portionGrams: number;
  per100g: Macros;
  ingredients: { name: string; amount: string }[];
  steps: string[];
}

export const RECIPES: Recipe[] = [
  {
    id: 'chicken-buckwheat',
    title: 'Куриная грудка с гречкой и овощами',
    emoji: '🍗',
    tags: ['cut', 'high_protein'],
    timeMin: 25,
    portionGrams: 380,
    per100g: { calories: 118, protein: 12.8, fats: 2.1, carbs: 12.3 },
    ingredients: [
      { name: 'Куриная грудка', amount: '150 г' },
      { name: 'Гречка (сухая)', amount: '60 г' },
      { name: 'Брокколи', amount: '100 г' },
      { name: 'Оливковое масло', amount: '5 мл' },
      { name: 'Соль, перец, паприка', amount: 'по вкусу' },
    ],
    steps: [
      'Отварите гречку в подсоленной воде 15 минут.',
      'Нарежьте грудку полосками, приправьте паприкой и перцем.',
      'Обжарьте грудку на масле 6–7 минут до золотистого цвета.',
      'Брокколи приготовьте на пару 5 минут.',
      'Выложите гречку, курицу и брокколи в тарелку.',
    ],
  },
  {
    id: 'protein-oatmeal',
    title: 'Протеиновая овсянка с бананом',
    emoji: '🥣',
    tags: ['bulk', 'quick', 'high_protein'],
    timeMin: 7,
    portionGrams: 420,
    per100g: { calories: 152, protein: 9.6, fats: 3.4, carbs: 21.2 },
    ingredients: [
      { name: 'Овсяные хлопья', amount: '80 г' },
      { name: 'Молоко 2,5%', amount: '250 мл' },
      { name: 'Сывороточный протеин', amount: '30 г' },
      { name: 'Банан', amount: '1 шт.' },
      { name: 'Арахисовая паста', amount: '10 г' },
    ],
    steps: [
      'Залейте хлопья молоком и варите 4 минуты, помешивая.',
      'Снимите с огня, дайте остыть 1 минуту и вмешайте протеин.',
      'Добавьте нарезанный банан и арахисовую пасту.',
    ],
  },
  {
    id: 'tuna-salad',
    title: 'Салат с тунцом и яйцом',
    emoji: '🥗',
    tags: ['cut', 'quick', 'high_protein'],
    timeMin: 10,
    portionGrams: 300,
    per100g: { calories: 88, protein: 11.5, fats: 3.6, carbs: 2.6 },
    ingredients: [
      { name: 'Тунец в собственном соку', amount: '1 банка (150 г)' },
      { name: 'Яйцо варёное', amount: '2 шт.' },
      { name: 'Огурец, томаты черри', amount: '150 г' },
      { name: 'Листья салата', amount: '50 г' },
      { name: 'Греческий йогурт 2%', amount: '30 г' },
    ],
    steps: [
      'Нарежьте овощи и яйца.',
      'Слейте жидкость с тунца и разомните вилкой.',
      'Смешайте всё и заправьте йогуртом с лимонным соком.',
    ],
  },
  {
    id: 'beef-rice-bowl',
    title: 'Боул с говядиной и рисом',
    emoji: '🍚',
    tags: ['bulk', 'high_protein'],
    timeMin: 30,
    portionGrams: 450,
    per100g: { calories: 165, protein: 10.4, fats: 5.2, carbs: 18.7 },
    ingredients: [
      { name: 'Говядина (вырезка)', amount: '150 г' },
      { name: 'Рис (сухой)', amount: '90 г' },
      { name: 'Авокадо', amount: '½ шт.' },
      { name: 'Кукуруза', amount: '50 г' },
      { name: 'Соевый соус', amount: '15 мл' },
    ],
    steps: [
      'Отварите рис.',
      'Нарежьте говядину тонкими полосками и обжарьте 4 минуты на сильном огне.',
      'Добавьте соевый соус и потушите ещё минуту.',
      'Соберите боул: рис, говядина, авокадо и кукуруза.',
    ],
  },
  {
    id: 'cottage-cheese-pancakes',
    title: 'Сырники без муки в духовке',
    emoji: '🥞',
    tags: ['cut', 'high_protein'],
    timeMin: 25,
    portionGrams: 250,
    per100g: { calories: 142, protein: 16.8, fats: 4.6, carbs: 8.4 },
    ingredients: [
      { name: 'Творог 5%', amount: '400 г' },
      { name: 'Яйцо', amount: '1 шт.' },
      { name: 'Рисовая мука или овсяные отруби', amount: '30 г' },
      { name: 'Подсластитель, ваниль', amount: 'по вкусу' },
    ],
    steps: [
      'Смешайте творог, яйцо, отруби и подсластитель.',
      'Сформируйте 8 сырников и выложите на пергамент.',
      'Запекайте 20 минут при 180 °C.',
    ],
  },
  {
    id: 'omelette',
    title: 'Белковый омлет со шпинатом',
    emoji: '🍳',
    tags: ['cut', 'quick', 'high_protein'],
    timeMin: 8,
    portionGrams: 280,
    per100g: { calories: 86, protein: 10.2, fats: 4.3, carbs: 1.6 },
    ingredients: [
      { name: 'Яйцо', amount: '2 шт.' },
      { name: 'Яичные белки', amount: '120 г' },
      { name: 'Шпинат', amount: '50 г' },
      { name: 'Сыр лёгкий', amount: '20 г' },
    ],
    steps: [
      'Взбейте яйца с белками и щепоткой соли.',
      'Обжарьте шпинат 1 минуту на антипригарной сковороде.',
      'Залейте яйцами, посыпьте сыром и готовьте под крышкой 4 минуты.',
    ],
  },
  {
    id: 'mass-shake',
    title: 'Гейнер-смузи домашний',
    emoji: '🥤',
    tags: ['bulk', 'quick'],
    timeMin: 3,
    portionGrams: 500,
    per100g: { calories: 160, protein: 8.6, fats: 5.4, carbs: 19.8 },
    ingredients: [
      { name: 'Молоко 3,2%', amount: '300 мл' },
      { name: 'Овсяные хлопья', amount: '50 г' },
      { name: 'Банан', amount: '1 шт.' },
      { name: 'Протеин', amount: '30 г' },
      { name: 'Мёд', amount: '15 г' },
    ],
    steps: ['Положите всё в блендер.', 'Взбейте 40 секунд до однородности.'],
  },
  {
    id: 'salmon-potato',
    title: 'Лосось с запечённым картофелем',
    emoji: '🐟',
    tags: ['bulk', 'high_protein'],
    timeMin: 35,
    portionGrams: 400,
    per100g: { calories: 146, protein: 9.8, fats: 6.4, carbs: 12.2 },
    ingredients: [
      { name: 'Филе лосося', amount: '150 г' },
      { name: 'Картофель', amount: '200 г' },
      { name: 'Спаржа или стручковая фасоль', amount: '80 г' },
      { name: 'Лимон, розмарин', amount: 'по вкусу' },
    ],
    steps: [
      'Нарежьте картофель дольками и запекайте 20 минут при 200 °C.',
      'Добавьте лосось и спаржу на противень, сбрызните лимоном.',
      'Запекайте ещё 12 минут.',
    ],
  },
  {
    id: 'turkey-wrap',
    title: 'Ролл с индейкой',
    emoji: '🌯',
    tags: ['quick', 'high_protein'],
    timeMin: 10,
    portionGrams: 260,
    per100g: { calories: 158, protein: 13.5, fats: 4.8, carbs: 15.0 },
    ingredients: [
      { name: 'Цельнозерновая лепёшка', amount: '1 шт.' },
      { name: 'Филе индейки (готовое)', amount: '120 г' },
      { name: 'Овощи (салат, томат, огурец)', amount: '80 г' },
      { name: 'Йогуртовый соус', amount: '20 г' },
    ],
    steps: ['Нарежьте индейку и овощи.', 'Смажьте лепёшку соусом, выложите начинку и сверните.', 'Прогрейте на сухой сковороде 1 минуту с каждой стороны.'],
  },
  {
    id: 'cottage-bowl',
    title: 'Творожный боул с ягодами',
    emoji: '🫐',
    tags: ['cut', 'quick', 'high_protein'],
    timeMin: 3,
    portionGrams: 280,
    per100g: { calories: 96, protein: 12.4, fats: 2.6, carbs: 6.2 },
    ingredients: [
      { name: 'Творог 2%', amount: '200 г' },
      { name: 'Ягоды (замороженные)', amount: '70 г' },
      { name: 'Миндаль', amount: '10 г' },
    ],
    steps: ['Выложите творог в миску.', 'Добавьте ягоды и рубленый миндаль.'],
  },
];

export const recipeById = (id: string) => RECIPES.find((r) => r.id === id);
