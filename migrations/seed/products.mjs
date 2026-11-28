// Базовые продукты VOLT FIT AI (облачный каталог, источник для миграции 0009 — см.
// scripts/generate-catalog.mjs). Значения — на 100 г съедобной части (сырой продукт, если не указано
// иное), по справочным таблицам USDA FoodData Central (SR Legacy) и таблицам химического состава
// российских продуктов, округлены. null — значение неизвестно (не ноль).
//
// Формат строки: [slug, название RU, название EN, категория,
//   ккал, белки, жиры, углеводы, клетчатка, сахара, соль, насыщ. жиры, доп. поля]
// Доп. поля: density — плотность г/мл (для пересчёта мл ↔ г), serving — масса типичной порции, г,
//   servingLabel — подпись порции, allergens — коды аллергенов (см. ALLERGENS ниже).

export const ALLERGENS = {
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

export const PRODUCT_CATEGORIES = {
  grains: 'Крупы, хлеб, макароны',
  legumes: 'Бобовые и соя',
  dairy: 'Молочные продукты',
  eggs: 'Яйца',
  meat: 'Мясо и птица',
  fish: 'Рыба и морепродукты',
  vegetables: 'Овощи и зелень',
  fruits: 'Фрукты, ягоды, сухофрукты',
  nuts: 'Орехи и семена',
  fats: 'Масла и жиры',
  condiments: 'Соусы и приправы',
  sweets: 'Сладости',
  drinks: 'Напитки',
};

// prettier-ignore
export const PRODUCTS = [
  // ───── Крупы, хлеб, макароны ─────
  ['oats_rolled', 'Овсяные хлопья', 'Rolled oats', 'grains', 379, 13.2, 6.5, 67.7, 10.1, 1.0, 0.02, 1.1, { serving: 50, allergens: ['gluten'] }],
  ['buckwheat_dry', 'Гречка (сухая)', 'Buckwheat groats, dry', 'grains', 343, 13.3, 3.4, 71.5, 10.0, null, 0.0, 0.7, { serving: 60 }],
  ['buckwheat_cooked', 'Гречка варёная', 'Buckwheat groats, cooked', 'grains', 92, 3.4, 0.6, 19.9, 2.7, 0.9, 0.01, 0.1, { serving: 150 }],
  ['rice_white_dry', 'Рис белый (сухой)', 'White rice, dry', 'grains', 365, 7.1, 0.7, 80.0, 1.3, 0.1, 0.01, 0.2, { serving: 60 }],
  ['rice_white_cooked', 'Рис белый варёный', 'White rice, cooked', 'grains', 130, 2.7, 0.3, 28.2, 0.4, 0.1, 0.0, 0.1, { serving: 150 }],
  ['rice_brown_dry', 'Рис бурый (сухой)', 'Brown rice, dry', 'grains', 370, 7.9, 2.9, 77.2, 3.5, 0.9, 0.02, 0.6, { serving: 60 }],
  ['pasta_dry', 'Макароны из твёрдых сортов (сухие)', 'Pasta, dry', 'grains', 371, 13.0, 1.5, 74.7, 3.2, 2.7, 0.02, 0.3, { serving: 80, allergens: ['gluten'] }],
  ['pasta_cooked', 'Макароны варёные', 'Pasta, cooked', 'grains', 158, 5.8, 0.9, 30.9, 1.8, 0.6, 0.0, 0.2, { serving: 180, allergens: ['gluten'] }],
  ['quinoa_dry', 'Киноа (сухая)', 'Quinoa, dry', 'grains', 368, 14.1, 6.1, 64.2, 7.0, null, 0.01, 0.7, { serving: 60 }],
  ['bulgur_dry', 'Булгур (сухой)', 'Bulgur, dry', 'grains', 342, 12.3, 1.3, 75.9, 12.5, 0.4, 0.04, 0.2, { serving: 60, allergens: ['gluten'] }],
  ['millet_dry', 'Пшено (сухое)', 'Millet, dry', 'grains', 378, 11.0, 4.2, 72.8, 8.5, null, 0.01, 0.7, { serving: 60 }],
  ['pearl_barley_dry', 'Перловка (сухая)', 'Pearl barley, dry', 'grains', 352, 9.9, 1.2, 77.7, 15.6, 0.8, 0.02, 0.2, { serving: 60, allergens: ['gluten'] }],
  ['semolina_dry', 'Манная крупа', 'Semolina', 'grains', 360, 12.7, 1.1, 72.8, 3.9, null, 0.0, 0.2, { serving: 40, allergens: ['gluten'] }],
  ['couscous_dry', 'Кускус (сухой)', 'Couscous, dry', 'grains', 376, 12.8, 0.6, 77.4, 5.0, null, 0.03, 0.1, { serving: 60, allergens: ['gluten'] }],
  ['wheat_flour', 'Мука пшеничная', 'Wheat flour', 'grains', 364, 10.3, 1.0, 76.3, 2.7, 0.3, 0.0, 0.2, { allergens: ['gluten'] }],
  ['whole_wheat_flour', 'Мука цельнозерновая', 'Whole wheat flour', 'grains', 340, 13.2, 2.5, 72.0, 10.7, 0.4, 0.01, 0.4, { allergens: ['gluten'] }],
  ['bread_wholegrain', 'Хлеб цельнозерновой', 'Whole grain bread', 'grains', 252, 12.4, 3.5, 42.7, 6.0, 4.4, 1.1, 0.7, { serving: 30, servingLabel: 'ломтик', allergens: ['gluten'] }],
  ['bread_white', 'Хлеб пшеничный', 'White bread', 'grains', 266, 7.6, 3.3, 50.6, 2.4, 5.7, 1.2, 0.7, { serving: 30, servingLabel: 'ломтик', allergens: ['gluten'] }],
  ['bread_rye', 'Хлеб ржаной', 'Rye bread', 'grains', 259, 8.5, 3.3, 48.3, 5.8, 3.9, 1.6, 0.6, { serving: 30, servingLabel: 'ломтик', allergens: ['gluten'] }],
  ['lavash', 'Лаваш тонкий', 'Thin lavash', 'grains', 277, 9.1, 1.1, 56.2, null, null, null, null, { serving: 60, servingLabel: 'лист', allergens: ['gluten'] }],
  ['crispbread_rye', 'Хлебцы ржаные', 'Rye crispbread', 'grains', 366, 7.9, 1.3, 82.2, 16.5, 1.1, 0.7, 0.1, { serving: 10, servingLabel: 'хлебец', allergens: ['gluten'] }],
  ['corn_flakes', 'Кукурузные хлопья', 'Corn flakes', 'grains', 357, 7.5, 0.4, 84.1, 3.3, 9.6, 1.8, 0.1, { serving: 30 }],

  // ───── Бобовые и соя ─────
  ['lentils_dry', 'Чечевица (сухая)', 'Lentils, dry', 'legumes', 352, 24.6, 1.1, 63.4, 10.7, 2.0, 0.02, 0.2, { serving: 60 }],
  ['lentils_cooked', 'Чечевица варёная', 'Lentils, cooked', 'legumes', 116, 9.0, 0.4, 20.1, 7.9, 1.8, 0.01, 0.1, { serving: 150 }],
  ['chickpeas_dry', 'Нут (сухой)', 'Chickpeas, dry', 'legumes', 378, 20.5, 6.0, 63.0, 12.2, 10.7, 0.06, 0.6, { serving: 60 }],
  ['chickpeas_canned', 'Нут консервированный (без жидкости)', 'Chickpeas, canned, drained', 'legumes', 139, 7.1, 2.8, 22.5, 7.6, null, 0.6, 0.3, { serving: 120 }],
  ['kidney_beans_cooked', 'Фасоль красная варёная', 'Red kidney beans, cooked', 'legumes', 127, 8.7, 0.5, 22.8, 6.4, 0.3, 0.0, 0.1, { serving: 120 }],
  ['green_peas_frozen', 'Горошек зелёный замороженный', 'Green peas, frozen', 'legumes', 77, 5.2, 0.4, 13.6, 4.5, 3.2, 0.27, 0.1, { serving: 80 }],
  ['tofu_firm', 'Тофу твёрдый', 'Firm tofu', 'legumes', 144, 17.3, 8.7, 2.8, 2.3, null, 0.03, 1.3, { serving: 100, allergens: ['soy'] }],
  ['soy_milk', 'Соевый напиток без сахара', 'Soy drink, unsweetened', 'legumes', 33, 2.9, 1.6, 1.7, 0.4, 0.3, 0.1, 0.2, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['soy'] }],
  ['hummus', 'Хумус', 'Hummus', 'legumes', 166, 7.9, 9.6, 14.3, 6.0, 0.3, 0.95, 1.4, { serving: 50, allergens: ['sesame'] }],
  ['peanut_butter', 'Арахисовая паста', 'Peanut butter', 'legumes', 588, 25.1, 50.4, 19.6, 6.0, 9.2, 1.1, 10.3, { serving: 15, servingLabel: 'ст. ложка', allergens: ['peanuts'] }],

  // ───── Молочные продукты ─────
  ['milk_1_5', 'Молоко 1,5%', 'Milk 1.5%', 'dairy', 44, 2.8, 1.5, 4.7, 0.0, 4.7, 0.1, 1.0, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['milk'] }],
  ['milk_2_5', 'Молоко 2,5%', 'Milk 2.5%', 'dairy', 52, 2.8, 2.5, 4.7, 0.0, 4.7, 0.1, 1.6, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['milk'] }],
  ['milk_3_2', 'Молоко 3,2%', 'Milk 3.2%', 'dairy', 59, 2.9, 3.2, 4.7, 0.0, 4.7, 0.1, 2.0, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['milk'] }],
  ['kefir_1', 'Кефир 1%', 'Kefir 1%', 'dairy', 40, 3.0, 1.0, 4.0, 0.0, 4.0, 0.1, 0.6, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['milk'] }],
  ['kefir_2_5', 'Кефир 2,5%', 'Kefir 2.5%', 'dairy', 53, 2.9, 2.5, 4.0, 0.0, 4.0, 0.1, 1.6, { density: 1.03, serving: 250, servingLabel: 'стакан', allergens: ['milk'] }],
  ['cottage_cheese_0', 'Творог 0%', 'Cottage cheese 0%', 'dairy', 71, 16.5, 0.5, 1.3, 0.0, 1.3, 0.1, 0.3, { serving: 180, servingLabel: 'пачка', allergens: ['milk'] }],
  ['cottage_cheese_5', 'Творог 5%', 'Cottage cheese 5%', 'dairy', 121, 17.2, 5.0, 1.8, 0.0, 1.8, 0.1, 3.0, { serving: 180, servingLabel: 'пачка', allergens: ['milk'] }],
  ['cottage_cheese_9', 'Творог 9%', 'Cottage cheese 9%', 'dairy', 159, 16.7, 9.0, 2.0, 0.0, 2.0, 0.1, 5.4, { serving: 180, servingLabel: 'пачка', allergens: ['milk'] }],
  ['greek_yogurt_2', 'Греческий йогурт 2%', 'Greek yogurt 2%', 'dairy', 73, 10.0, 1.9, 3.9, 0.0, 3.6, 0.09, 1.2, { serving: 150, allergens: ['milk'] }],
  ['yogurt_natural', 'Йогурт натуральный 3,2%', 'Plain yogurt 3.2%', 'dairy', 61, 3.5, 3.3, 4.7, 0.0, 4.7, 0.12, 2.1, { serving: 150, allergens: ['milk'] }],
  ['sour_cream_15', 'Сметана 15%', 'Sour cream 15%', 'dairy', 158, 2.6, 15.0, 3.0, 0.0, 3.0, 0.1, 9.0, { serving: 20, servingLabel: 'ст. ложка', allergens: ['milk'] }],
  ['cream_10', 'Сливки 10%', 'Cream 10%', 'dairy', 118, 3.0, 10.0, 4.0, 0.0, 4.0, 0.1, 6.3, { density: 1.01, allergens: ['milk'] }],
  ['cheese_hard', 'Сыр твёрдый (типа гауды)', 'Hard cheese (gouda type)', 'dairy', 356, 24.9, 27.4, 2.2, 0.0, 2.2, 2.0, 17.6, { serving: 20, servingLabel: 'ломтик', allergens: ['milk'] }],
  ['mozzarella', 'Моцарелла', 'Mozzarella', 'dairy', 300, 22.2, 22.4, 2.2, 0.0, 1.0, 1.6, 13.2, { serving: 30, allergens: ['milk'] }],
  ['feta', 'Фета', 'Feta', 'dairy', 264, 14.2, 21.3, 4.1, 0.0, 4.1, 2.9, 14.9, { serving: 30, allergens: ['milk'] }],
  ['parmesan', 'Пармезан', 'Parmesan', 'dairy', 392, 35.8, 25.8, 3.2, 0.0, 0.8, 4.0, 16.4, { serving: 10, allergens: ['milk'] }],
  ['ricotta', 'Рикотта', 'Ricotta', 'dairy', 174, 11.3, 13.0, 3.0, 0.0, 0.3, 0.2, 8.3, { serving: 50, allergens: ['milk'] }],
  ['butter', 'Сливочное масло 82,5%', 'Butter 82.5%', 'fats', 717, 0.9, 81.1, 0.1, 0.0, 0.1, 0.03, 51.4, { serving: 10, allergens: ['milk'] }],

  // ───── Яйца ─────
  ['egg', 'Яйцо куриное', 'Chicken egg', 'eggs', 143, 12.6, 9.5, 0.7, 0.0, 0.4, 0.36, 3.1, { serving: 55, servingLabel: 'шт.', allergens: ['eggs'] }],
  ['egg_white', 'Яичный белок', 'Egg white', 'eggs', 52, 10.9, 0.2, 0.7, 0.0, 0.7, 0.41, 0.0, { serving: 33, servingLabel: 'шт.', allergens: ['eggs'] }],

  // ───── Мясо и птица (сырые) ─────
  ['chicken_breast', 'Куриная грудка (филе)', 'Chicken breast, raw', 'meat', 120, 22.5, 2.6, 0.0, 0.0, 0.0, 0.11, 0.6, { serving: 150 }],
  ['chicken_breast_cooked', 'Куриная грудка запечённая', 'Chicken breast, roasted', 'meat', 165, 31.0, 3.6, 0.0, 0.0, 0.0, 0.19, 1.0, { serving: 120 }],
  ['chicken_thigh', 'Куриное бедро без кожи', 'Chicken thigh, skinless, raw', 'meat', 121, 19.7, 4.1, 0.0, 0.0, 0.0, 0.24, 1.0, { serving: 150 }],
  ['turkey_breast', 'Филе индейки', 'Turkey breast, raw', 'meat', 114, 23.7, 1.5, 0.0, 0.0, 0.0, 0.3, 0.4, { serving: 150 }],
  ['turkey_mince', 'Фарш индейки', 'Ground turkey, raw', 'meat', 148, 19.7, 7.7, 0.0, 0.0, 0.0, 0.17, 1.9, { serving: 150 }],
  ['beef_lean', 'Говядина постная (вырезка)', 'Lean beef, raw', 'meat', 158, 22.2, 7.1, 0.0, 0.0, 0.0, 0.17, null, { serving: 150 }],
  ['beef_mince_15', 'Фарш говяжий 15% жира', 'Ground beef 85/15, raw', 'meat', 215, 18.6, 15.0, 0.0, 0.0, 0.0, 0.17, 5.7, { serving: 150 }],
  ['pork_tenderloin', 'Свиная вырезка', 'Pork tenderloin, raw', 'meat', 120, 21.0, 3.5, 0.0, 0.0, 0.0, 0.13, 1.2, { serving: 150 }],
  ['beef_liver', 'Печень говяжья', 'Beef liver, raw', 'meat', 135, 20.4, 3.6, 3.9, 0.0, 0.0, 0.18, 1.2, { serving: 120 }],

  // ───── Рыба и морепродукты (сырые) ─────
  ['salmon', 'Лосось (сёмга)', 'Atlantic salmon, raw', 'fish', 208, 20.4, 13.4, 0.0, 0.0, 0.0, 0.15, 3.1, { serving: 150, allergens: ['fish'] }],
  ['trout', 'Форель', 'Rainbow trout, raw', 'fish', 141, 19.9, 6.2, 0.0, 0.0, 0.0, 0.13, 1.8, { serving: 150, allergens: ['fish'] }],
  ['cod', 'Треска', 'Cod, raw', 'fish', 82, 17.8, 0.7, 0.0, 0.0, 0.0, 0.14, 0.1, { serving: 150, allergens: ['fish'] }],
  ['pollock', 'Минтай', 'Alaska pollock, raw', 'fish', 56, 12.3, 0.4, 0.0, 0.0, 0.0, 0.25, null, { serving: 150, allergens: ['fish'] }],
  ['mackerel', 'Скумбрия', 'Atlantic mackerel, raw', 'fish', 205, 18.6, 13.9, 0.0, 0.0, 0.0, 0.23, 3.3, { serving: 120, allergens: ['fish'] }],
  ['tuna_canned', 'Тунец в собственном соку (без жидкости)', 'Tuna canned in water, drained', 'fish', 116, 25.5, 0.8, 0.0, 0.0, 0.0, 0.62, 0.2, { serving: 120, servingLabel: 'банка', allergens: ['fish'] }],
  ['shrimp', 'Креветки очищенные', 'Shrimp, peeled, raw', 'fish', 85, 20.1, 0.5, 0.0, 0.0, 0.0, 0.3, 0.1, { serving: 120, allergens: ['crustaceans'] }],
  ['squid', 'Кальмар', 'Squid, raw', 'fish', 92, 15.6, 1.4, 3.1, 0.0, 0.0, 0.11, 0.4, { serving: 120, allergens: ['molluscs'] }],

  // ───── Овощи и зелень (сырые) ─────
  ['potato', 'Картофель', 'Potato', 'vegetables', 77, 2.1, 0.1, 17.5, 2.1, 0.8, 0.02, 0.0, { serving: 150 }],
  ['sweet_potato', 'Батат', 'Sweet potato', 'vegetables', 86, 1.6, 0.1, 20.1, 3.0, 4.2, 0.14, 0.0, { serving: 150 }],
  ['carrot', 'Морковь', 'Carrot', 'vegetables', 41, 0.9, 0.2, 9.6, 2.8, 4.7, 0.17, 0.0, { serving: 80, servingLabel: 'шт.' }],
  ['onion', 'Лук репчатый', 'Onion', 'vegetables', 40, 1.1, 0.1, 9.3, 1.7, 4.2, 0.01, 0.0, { serving: 100, servingLabel: 'шт.' }],
  ['garlic', 'Чеснок', 'Garlic', 'vegetables', 149, 6.4, 0.5, 33.1, 2.1, 1.0, 0.04, 0.1, { serving: 5, servingLabel: 'зубчик' }],
  ['tomato', 'Помидор', 'Tomato', 'vegetables', 18, 0.9, 0.2, 3.9, 1.2, 2.6, 0.01, 0.0, { serving: 120, servingLabel: 'шт.' }],
  ['cherry_tomato', 'Помидоры черри', 'Cherry tomatoes', 'vegetables', 18, 0.9, 0.2, 3.9, 1.2, 2.6, 0.01, 0.0, { serving: 15, servingLabel: 'шт.' }],
  ['cucumber', 'Огурец', 'Cucumber', 'vegetables', 15, 0.7, 0.1, 3.6, 0.5, 1.7, 0.01, 0.0, { serving: 120, servingLabel: 'шт.' }],
  ['bell_pepper', 'Перец болгарский', 'Bell pepper', 'vegetables', 31, 1.0, 0.3, 6.0, 2.1, 4.2, 0.01, 0.0, { serving: 150, servingLabel: 'шт.' }],
  ['broccoli', 'Брокколи', 'Broccoli', 'vegetables', 34, 2.8, 0.4, 6.6, 2.6, 1.7, 0.08, 0.0, { serving: 150 }],
  ['cauliflower', 'Цветная капуста', 'Cauliflower', 'vegetables', 25, 1.9, 0.3, 5.0, 2.0, 1.9, 0.08, 0.1, { serving: 150 }],
  ['cabbage', 'Капуста белокочанная', 'White cabbage', 'vegetables', 25, 1.3, 0.1, 5.8, 2.5, 3.2, 0.05, 0.0, { serving: 150 }],
  ['zucchini', 'Кабачок', 'Zucchini', 'vegetables', 17, 1.2, 0.3, 3.1, 1.0, 2.5, 0.02, 0.1, { serving: 200, servingLabel: 'шт.' }],
  ['eggplant', 'Баклажан', 'Eggplant', 'vegetables', 25, 1.0, 0.2, 5.9, 3.0, 3.5, 0.01, 0.0, { serving: 250, servingLabel: 'шт.' }],
  ['spinach', 'Шпинат', 'Spinach', 'vegetables', 23, 2.9, 0.4, 3.6, 2.2, 0.4, 0.2, 0.1, { serving: 50 }],
  ['lettuce', 'Салат листовой', 'Lettuce', 'vegetables', 17, 1.2, 0.3, 3.3, 2.1, 1.2, 0.02, 0.0, { serving: 50 }],
  ['beetroot', 'Свёкла', 'Beetroot', 'vegetables', 43, 1.6, 0.2, 9.6, 2.8, 6.8, 0.2, 0.0, { serving: 150, servingLabel: 'шт.' }],
  ['mushrooms', 'Шампиньоны', 'White mushrooms', 'vegetables', 22, 3.1, 0.3, 3.3, 1.0, 2.0, 0.01, 0.1, { serving: 100 }],
  ['green_beans', 'Стручковая фасоль', 'Green beans', 'vegetables', 31, 1.8, 0.2, 7.0, 2.7, 3.3, 0.02, 0.1, { serving: 150 }],
  ['sweet_corn', 'Кукуруза сладкая варёная', 'Sweet corn, cooked', 'vegetables', 96, 3.4, 1.5, 21.0, 2.4, 4.5, 0.0, 0.2, { serving: 80 }],
  ['avocado', 'Авокадо', 'Avocado', 'vegetables', 160, 2.0, 14.7, 8.5, 6.7, 0.7, 0.02, 2.1, { serving: 140, servingLabel: 'шт. без косточки' }],
  ['celery', 'Сельдерей стеблевой', 'Celery stalk', 'vegetables', 16, 0.7, 0.2, 3.0, 1.6, 1.3, 0.2, 0.0, { serving: 40, allergens: ['celery'] }],
  ['parsley', 'Петрушка, укроп (зелень)', 'Parsley, dill', 'vegetables', 36, 3.0, 0.8, 6.3, 3.3, 0.9, 0.14, 0.1, { serving: 10 }],
  ['green_onion', 'Лук зелёный', 'Green onion', 'vegetables', 32, 1.8, 0.2, 7.3, 2.6, 2.3, 0.04, 0.0, { serving: 10 }],
  ['pumpkin', 'Тыква', 'Pumpkin', 'vegetables', 26, 1.0, 0.1, 6.5, 0.5, 2.8, 0.0, 0.1, { serving: 200 }],
  ['tomato_paste', 'Томатная паста', 'Tomato paste', 'vegetables', 82, 4.3, 0.5, 18.9, 4.1, 12.2, 0.15, 0.1, { serving: 15, servingLabel: 'ст. ложка' }],
  ['canned_tomatoes', 'Томаты в собственном соку', 'Canned tomatoes', 'vegetables', 32, 1.6, 0.3, 7.3, 1.9, 4.4, 0.47, 0.0, { serving: 200 }],

  // ───── Фрукты, ягоды, сухофрукты ─────
  ['apple', 'Яблоко', 'Apple', 'fruits', 52, 0.3, 0.2, 13.8, 2.4, 10.4, 0.0, 0.0, { serving: 180, servingLabel: 'шт.' }],
  ['banana', 'Банан', 'Banana', 'fruits', 89, 1.1, 0.3, 22.8, 2.6, 12.2, 0.0, 0.1, { serving: 120, servingLabel: 'шт. без кожуры' }],
  ['orange', 'Апельсин', 'Orange', 'fruits', 47, 0.9, 0.1, 11.8, 2.4, 9.4, 0.0, 0.0, { serving: 150, servingLabel: 'шт.' }],
  ['pear', 'Груша', 'Pear', 'fruits', 57, 0.4, 0.1, 15.2, 3.1, 9.8, 0.0, 0.0, { serving: 170, servingLabel: 'шт.' }],
  ['kiwi', 'Киви', 'Kiwi', 'fruits', 61, 1.1, 0.5, 14.7, 3.0, 9.0, 0.0, 0.0, { serving: 75, servingLabel: 'шт.' }],
  ['mango', 'Манго', 'Mango', 'fruits', 60, 0.8, 0.4, 15.0, 1.6, 13.7, 0.0, 0.1, { serving: 150 }],
  ['grapes', 'Виноград', 'Grapes', 'fruits', 69, 0.7, 0.2, 18.1, 0.9, 15.5, 0.0, 0.1, { serving: 150 }],
  ['lemon', 'Лимон', 'Lemon', 'fruits', 29, 1.1, 0.3, 9.3, 2.8, 2.5, 0.0, 0.0, { serving: 60, servingLabel: 'шт.' }],
  ['strawberry', 'Клубника', 'Strawberry', 'fruits', 32, 0.7, 0.3, 7.7, 2.0, 4.9, 0.0, 0.0, { serving: 150 }],
  ['blueberry', 'Черника, голубика', 'Blueberries', 'fruits', 57, 0.7, 0.3, 14.5, 2.4, 10.0, 0.0, 0.0, { serving: 100 }],
  ['raspberry', 'Малина', 'Raspberries', 'fruits', 52, 1.2, 0.7, 11.9, 6.5, 4.4, 0.0, 0.0, { serving: 100 }],
  ['dates', 'Финики сушёные', 'Dates, dried', 'fruits', 282, 2.5, 0.4, 75.0, 8.0, 63.4, 0.0, 0.0, { serving: 8, servingLabel: 'шт.' }],
  ['raisins', 'Изюм', 'Raisins', 'fruits', 299, 3.1, 0.5, 79.2, 3.7, 59.2, 0.03, 0.1, { serving: 20 }],
  ['dried_apricots', 'Курага', 'Dried apricots', 'fruits', 241, 3.4, 0.5, 62.6, 7.3, 53.4, 0.03, 0.0, { serving: 30 }],
  ['prunes', 'Чернослив', 'Prunes', 'fruits', 240, 2.2, 0.4, 63.9, 7.1, 38.1, 0.0, 0.1, { serving: 30 }],

  // ───── Орехи и семена ─────
  ['almonds', 'Миндаль', 'Almonds', 'nuts', 579, 21.2, 49.9, 21.6, 12.5, 4.4, 0.0, 3.8, { serving: 30, allergens: ['nuts'] }],
  ['walnuts', 'Грецкий орех', 'Walnuts', 'nuts', 654, 15.2, 65.2, 13.7, 6.7, 2.6, 0.0, 6.1, { serving: 30, allergens: ['nuts'] }],
  ['cashews', 'Кешью', 'Cashews', 'nuts', 553, 18.2, 43.9, 30.2, 3.3, 5.9, 0.03, 7.8, { serving: 30, allergens: ['nuts'] }],
  ['peanuts', 'Арахис', 'Peanuts', 'nuts', 567, 25.8, 49.2, 16.1, 8.5, 4.7, 0.05, 6.3, { serving: 30, allergens: ['peanuts'] }],
  ['sunflower_seeds', 'Семечки подсолнечника очищенные', 'Sunflower seeds', 'nuts', 584, 20.8, 51.5, 20.0, 8.6, 2.6, 0.02, 4.5, { serving: 20 }],
  ['pumpkin_seeds', 'Тыквенные семечки очищенные', 'Pumpkin seeds', 'nuts', 559, 30.2, 49.0, 10.7, 6.0, 1.4, 0.02, 8.7, { serving: 20 }],
  ['chia_seeds', 'Семена чиа', 'Chia seeds', 'nuts', 486, 16.5, 30.7, 42.1, 34.4, null, 0.04, 3.3, { serving: 15 }],
  ['flax_seeds', 'Семена льна', 'Flax seeds', 'nuts', 534, 18.3, 42.2, 28.9, 27.3, 1.6, 0.08, 3.7, { serving: 10 }],
  ['sesame_seeds', 'Кунжут', 'Sesame seeds', 'nuts', 573, 17.7, 49.7, 23.4, 11.8, 0.3, 0.03, 7.0, { serving: 10, allergens: ['sesame'] }],

  // ───── Масла и жиры ─────
  ['olive_oil', 'Оливковое масло', 'Olive oil', 'fats', 884, 0.0, 100.0, 0.0, 0.0, 0.0, 0.0, 13.8, { density: 0.91, serving: 10, servingLabel: 'ст. ложка' }],
  ['sunflower_oil', 'Подсолнечное масло', 'Sunflower oil', 'fats', 884, 0.0, 100.0, 0.0, 0.0, 0.0, 0.0, 10.3, { density: 0.92, serving: 10, servingLabel: 'ст. ложка' }],

  // ───── Соусы и приправы ─────
  ['soy_sauce', 'Соевый соус', 'Soy sauce', 'condiments', 53, 8.1, 0.6, 4.9, 0.8, 0.4, 14.1, 0.1, { density: 1.2, serving: 15, servingLabel: 'ст. ложка', allergens: ['soy', 'gluten'] }],
  ['mustard', 'Горчица столовая', 'Prepared mustard', 'condiments', 60, 3.7, 3.3, 5.8, 4.0, 0.9, 2.8, 0.2, { serving: 10, allergens: ['mustard'] }],
  ['ketchup', 'Кетчуп', 'Ketchup', 'condiments', 101, 1.0, 0.1, 27.4, 0.3, 21.3, 2.3, 0.0, { serving: 15, servingLabel: 'ст. ложка' }],
  ['mayonnaise', 'Майонез 67%', 'Mayonnaise 67%', 'condiments', 627, 1.0, 67.0, 2.6, 0.0, 2.6, 1.6, 10.5, { serving: 15, servingLabel: 'ст. ложка', allergens: ['eggs', 'mustard'] }],
  ['salt', 'Соль поваренная', 'Table salt', 'condiments', 0, 0.0, 0.0, 0.0, 0.0, 0.0, 99.8, 0.0, { serving: 1 }],
  ['lemon_juice', 'Лимонный сок', 'Lemon juice', 'condiments', 22, 0.4, 0.2, 6.9, 0.3, 2.5, 0.0, 0.0, { density: 1.03, serving: 15, servingLabel: 'ст. ложка' }],
  ['cocoa_powder', 'Какао-порошок без сахара', 'Cocoa powder, unsweetened', 'condiments', 228, 19.6, 13.7, 57.9, 37.0, 1.8, 0.05, 8.1, { serving: 5 }],
  ['cinnamon', 'Корица молотая', 'Ground cinnamon', 'condiments', 247, 4.0, 1.2, 80.6, 53.1, 2.2, 0.03, 0.3, { serving: 2 }],

  // ───── Сладости ─────
  ['honey', 'Мёд', 'Honey', 'sweets', 304, 0.3, 0.0, 82.4, 0.2, 82.1, 0.01, 0.0, { density: 1.42, serving: 10, servingLabel: 'ч. ложка с горкой' }],
  ['sugar', 'Сахар', 'Sugar', 'sweets', 387, 0.0, 0.0, 100.0, 0.0, 99.8, 0.0, 0.0, { serving: 5, servingLabel: 'ч. ложка' }],
  ['dark_chocolate', 'Горький шоколад 70–85%', 'Dark chocolate 70–85%', 'sweets', 598, 7.8, 42.6, 45.9, 10.9, 24.0, 0.05, 24.5, { serving: 10, servingLabel: 'долька' }],

  // ───── Напитки ─────
  ['water', 'Вода', 'Water', 'drinks', 0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, { density: 1.0 }],
  ['orange_juice', 'Апельсиновый сок', 'Orange juice', 'drinks', 45, 0.7, 0.2, 10.4, 0.2, 8.4, 0.0, 0.0, { density: 1.04, serving: 250, servingLabel: 'стакан' }],
  ['coffee_black', 'Кофе чёрный без сахара', 'Black coffee', 'drinks', 1, 0.1, 0.0, 0.0, 0.0, 0.0, 0.01, 0.0, { density: 1.0, serving: 200, servingLabel: 'чашка' }],
  ['tea_black', 'Чай без сахара', 'Tea, unsweetened', 'drinks', 1, 0.0, 0.0, 0.3, 0.0, 0.0, 0.0, 0.0, { density: 1.0, serving: 250, servingLabel: 'чашка' }],
  ['cola', 'Кола (с сахаром)', 'Cola, regular', 'drinks', 42, 0.0, 0.0, 10.6, 0.0, 10.6, 0.01, 0.0, { density: 1.04, serving: 330, servingLabel: 'банка' }],
];
