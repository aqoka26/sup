// Второй выпуск базовых продуктов (миграция 0016, см. scripts/generate-catalog.mjs):
// популярные в России продукты и готовые блюда. Значения на 100 г, по справочным таблицам
// (USDA FoodData Central, таблицы химического состава российских продуктов), округлены.
// Для готовых блюд — типичная домашняя рецептура, отмечено «в среднем»: состав у разных
// рецептов и производителей отличается. null — значение неизвестно (не ноль).
// Формат строки тот же, что в products.mjs.

// prettier-ignore
export const PRODUCTS_EXTRA = [
  // ───── Крупы, хлеб, каши ─────
  ['oatmeal_water', 'Овсяная каша на воде', 'Oatmeal cooked in water', 'grains', 71, 2.5, 1.5, 12.0, 1.7, 0.3, 0.0, 0.3, { serving: 250, allergens: ['gluten'] }],
  ['oatmeal_milk', 'Овсяная каша на молоке 2,5%', 'Oatmeal cooked in milk', 'grains', 102, 3.9, 2.3, 16.3, 1.4, 3.0, 0.1, 1.2, { serving: 250, allergens: ['gluten', 'milk'] }],
  ['rice_brown_cooked', 'Рис бурый варёный', 'Brown rice, cooked', 'grains', 123, 2.7, 1.0, 25.6, 1.6, 0.2, 0.0, 0.3, { serving: 150 }],
  ['millet_porridge', 'Пшённая каша на воде', 'Millet porridge', 'grains', 90, 3.0, 0.7, 17.0, 1.2, null, 0.0, 0.1, { serving: 200 }],
  ['bulgur_cooked', 'Булгур варёный', 'Bulgur, cooked', 'grains', 83, 3.1, 0.2, 18.6, 4.5, 0.1, 0.0, 0.0, { serving: 150, allergens: ['gluten'] }],
  ['bread_borodinsky', 'Хлеб бородинский', 'Borodinsky rye bread', 'grains', 208, 6.8, 1.3, 40.7, 5.8, 6.0, 1.1, 0.2, { serving: 30, allergens: ['gluten'] }],
  ['baton', 'Батон нарезной', 'White loaf', 'grains', 262, 7.5, 2.9, 51.4, 2.2, 3.8, 1.2, 0.6, { serving: 30, allergens: ['gluten'] }],
  ['tortilla_wheat', 'Тортилья пшеничная', 'Wheat tortilla', 'grains', 306, 8.2, 7.9, 50.0, 3.5, 2.5, 1.2, 2.8, { serving: 60, allergens: ['gluten'] }],
  ['soba_cooked', 'Гречневая лапша соба варёная', 'Soba noodles, cooked', 'grains', 99, 5.1, 0.1, 21.4, null, null, 0.2, 0.0, { serving: 180, allergens: ['gluten'] }],
  ['rice_noodles_cooked', 'Рисовая лапша варёная', 'Rice noodles, cooked', 'grains', 108, 1.8, 0.2, 24.0, 1.0, 0.1, 0.0, 0.0, { serving: 180 }],
  ['instant_noodles', 'Лапша быстрого приготовления (сухая)', 'Instant noodles, dry', 'grains', 440, 9.0, 17.0, 62.0, 2.4, 2.0, 3.5, 8.0, { serving: 60, allergens: ['gluten'] }],
  ['granola', 'Гранола', 'Granola', 'grains', 471, 10.0, 20.0, 64.0, 5.3, 20.0, 0.1, 3.7, { serving: 50, allergens: ['gluten', 'nuts'] }],
  ['muesli', 'Мюсли без сахара', 'Muesli, unsweetened', 'grains', 340, 10.0, 6.0, 60.0, 8.0, 15.0, 0.05, 1.0, { serving: 50, allergens: ['gluten', 'nuts'] }],

  // ───── Готовые блюда (в среднем) ─────
  ['pelmeni_cooked', 'Пельмени варёные (в среднем)', 'Pelmeni dumplings, boiled', 'meat', 248, 11.0, 12.5, 23.0, 1.0, 1.0, 1.0, 5.0, { serving: 250, allergens: ['gluten', 'eggs'] }],
  ['vareniki_potato', 'Вареники с картофелем (в среднем)', 'Vareniki with potato', 'grains', 148, 4.4, 2.4, 27.0, 1.5, 1.0, 0.8, 0.6, { serving: 250, allergens: ['gluten'] }],
  ['borscht', 'Борщ с мясом (в среднем)', 'Borscht with meat', 'vegetables', 57, 2.9, 2.6, 5.6, 1.2, 2.6, 0.6, 0.9, { serving: 350, servingLabel: 'тарелка' }],
  ['shchi', 'Щи из свежей капусты (в среднем)', 'Cabbage soup', 'vegetables', 37, 1.7, 1.9, 3.6, 1.1, 1.8, 0.6, 0.6, { serving: 350, servingLabel: 'тарелка' }],
  ['chicken_soup', 'Куриный суп с лапшой (в среднем)', 'Chicken noodle soup', 'meat', 45, 3.3, 1.6, 4.2, 0.4, 0.4, 0.6, 0.4, { serving: 350, servingLabel: 'тарелка', allergens: ['gluten'] }],
  ['plov', 'Плов с говядиной (в среднем)', 'Plov with beef', 'meat', 180, 7.0, 8.0, 20.0, 0.8, 1.0, 0.7, 2.5, { serving: 300 }],
  ['olivier', 'Салат оливье (в среднем)', 'Olivier salad', 'vegetables', 198, 5.4, 16.7, 6.6, 1.3, 1.8, 0.8, 2.8, { serving: 150, allergens: ['eggs', 'mustard'] }],
  ['vinegret', 'Винегрет', 'Vinaigrette salad', 'vegetables', 76, 1.6, 4.6, 7.4, 2.2, 4.0, 0.9, 0.6, { serving: 150 }],
  ['syrniki', 'Сырники (в среднем)', 'Syrniki cottage cheese pancakes', 'dairy', 220, 15.0, 9.0, 19.0, 0.5, 8.0, 0.3, 4.5, { serving: 150, allergens: ['milk', 'eggs', 'gluten'] }],
  ['bliny', 'Блины на молоке (в среднем)', 'Bliny crepes', 'grains', 186, 6.0, 7.0, 25.0, 0.7, 5.0, 0.4, 2.0, { serving: 100, allergens: ['milk', 'eggs', 'gluten'] }],
  ['omelette', 'Омлет из яиц с молоком', 'Omelette with milk', 'eggs', 154, 10.0, 11.5, 2.0, 0.0, 1.5, 0.6, 3.5, { serving: 150, allergens: ['eggs', 'milk'] }],
  ['fried_eggs', 'Яичница из двух яиц', 'Fried eggs', 'eggs', 196, 13.6, 15.0, 0.8, 0.0, 0.4, 0.5, 4.3, { serving: 100, servingLabel: '2 яйца', allergens: ['eggs'] }],
  ['chicken_cutlet', 'Котлета куриная жареная (в среднем)', 'Chicken cutlet, fried', 'meat', 210, 17.0, 12.0, 8.0, 0.4, 1.0, 1.0, 3.0, { serving: 100, allergens: ['gluten', 'eggs'] }],
  ['beef_cutlet', 'Котлета говяжья жареная (в среднем)', 'Beef cutlet, fried', 'meat', 260, 15.0, 18.0, 9.0, 0.4, 1.0, 1.0, 7.0, { serving: 100, allergens: ['gluten', 'eggs'] }],
  ['pork_shashlik', 'Шашлык из свинины', 'Pork shashlik', 'meat', 260, 23.0, 18.5, 0.5, 0.0, 0.0, 1.0, 6.5, { serving: 200 }],
  ['chicken_shashlik', 'Шашлык из курицы (бедро)', 'Chicken thigh shashlik', 'meat', 190, 23.0, 10.5, 0.5, 0.0, 0.0, 1.0, 2.9, { serving: 200 }],
  ['grilled_chicken', 'Курица гриль', 'Rotisserie chicken', 'meat', 210, 22.0, 13.0, 0.5, 0.0, 0.0, 1.0, 3.7, { serving: 200 }],
  ['chicken_wings_baked', 'Крылья куриные запечённые', 'Chicken wings, baked', 'meat', 254, 24.0, 17.0, 0.0, 0.0, 0.0, 0.2, 4.7, { serving: 150 }],
  ['mashed_potatoes', 'Картофельное пюре с молоком и маслом', 'Mashed potatoes', 'vegetables', 106, 2.0, 4.2, 15.0, 1.3, 1.5, 0.3, 2.6, { serving: 200, allergens: ['milk'] }],
  ['fried_potatoes', 'Картофель жареный', 'Pan-fried potatoes', 'vegetables', 192, 2.8, 9.5, 23.0, 2.2, 0.5, 0.4, 1.0, { serving: 200 }],
  ['french_fries', 'Картофель фри', 'French fries', 'vegetables', 312, 3.4, 15.0, 41.0, 3.8, 0.3, 0.6, 2.3, { serving: 110 }],
  ['pizza_margherita', 'Пицца «Маргарита» (в среднем)', 'Pizza margherita', 'grains', 250, 11.0, 9.5, 30.0, 1.8, 3.0, 1.3, 4.5, { serving: 120, servingLabel: 'кусок', allergens: ['gluten', 'milk'] }],
  ['shawarma', 'Шаурма с курицей (в среднем)', 'Chicken shawarma wrap', 'meat', 210, 11.0, 10.0, 19.0, 1.5, 2.0, 1.1, 2.5, { serving: 350, servingLabel: 'шт.', allergens: ['gluten', 'eggs', 'milk'] }],
  ['burger_classic', 'Гамбургер (в среднем)', 'Hamburger', 'meat', 254, 13.0, 10.5, 27.0, 1.5, 6.0, 1.2, 3.8, { serving: 110, servingLabel: 'шт.', allergens: ['gluten', 'sesame'] }],
  ['sushi_roll', 'Ролл «Калифорния» (в среднем)', 'California roll', 'fish', 176, 6.0, 6.5, 24.0, 1.0, 3.5, 0.9, 1.0, { serving: 220, servingLabel: '8 шт.', allergens: ['fish', 'crustaceans', 'eggs', 'sesame'] }],
  ['lazy_cabbage_rolls', 'Голубцы (в среднем)', 'Cabbage rolls', 'meat', 120, 6.5, 6.5, 8.5, 1.3, 2.5, 0.7, 2.5, { serving: 250 }],
  ['buckwheat_with_meat', 'Гречка с тушёным мясом (в среднем)', 'Buckwheat with stewed beef', 'meat', 155, 9.5, 6.5, 15.0, 2.0, 0.5, 0.6, 2.2, { serving: 300 }],

  // ───── Мясо, колбасы, рыба ─────
  ['sausages_milk', 'Сосиски молочные', 'Frankfurters', 'meat', 266, 11.0, 23.9, 1.6, 0.0, 0.5, 2.0, 9.5, { serving: 50, servingLabel: 'шт.', allergens: ['milk'] }],
  ['doctor_sausage', 'Колбаса варёная «Докторская»', 'Bologna-style boiled sausage', 'meat', 257, 12.8, 22.2, 1.5, 0.0, 0.5, 2.2, 8.5, { serving: 30, allergens: ['milk'] }],
  ['salami', 'Колбаса сырокопчёная (салями)', 'Salami', 'meat', 407, 22.0, 34.0, 1.5, 0.0, 1.0, 4.0, 12.0, { serving: 20 }],
  ['ham', 'Ветчина', 'Ham', 'meat', 145, 17.0, 7.5, 1.5, 0.0, 1.0, 2.5, 2.5, { serving: 30 }],
  ['bacon', 'Бекон сырокопчёный', 'Bacon', 'meat', 417, 13.0, 40.0, 1.3, 0.0, 0.0, 2.5, 13.0, { serving: 20 }],
  ['canned_beef', 'Говядина тушёная (консервы)', 'Canned stewed beef', 'meat', 220, 16.8, 17.0, 0.0, 0.0, 0.0, 1.2, 8.0, { serving: 100 }],
  ['pork_neck', 'Свиная шея', 'Pork neck', 'meat', 267, 15.0, 23.0, 0.0, 0.0, 0.0, 0.2, 8.5, { serving: 150 }],
  ['lamb', 'Баранина (мякоть)', 'Lamb, lean', 'meat', 203, 16.3, 15.3, 0.0, 0.0, 0.0, 0.2, 7.0, { serving: 150 }],
  ['chicken_mince', 'Фарш куриный', 'Ground chicken', 'meat', 143, 17.4, 8.1, 0.0, 0.0, 0.0, 0.2, 2.3, { serving: 150 }],
  ['herring_salted', 'Сельдь солёная', 'Salted herring', 'fish', 217, 19.8, 15.4, 0.0, 0.0, 0.0, 9.0, 3.5, { serving: 50, allergens: ['fish'] }],
  ['pink_salmon', 'Горбуша', 'Pink salmon', 'fish', 127, 20.5, 4.4, 0.0, 0.0, 0.0, 0.2, 0.7, { serving: 150, allergens: ['fish'] }],
  ['crab_sticks', 'Крабовые палочки', 'Crab sticks (surimi)', 'fish', 95, 7.6, 0.5, 15.0, 0.5, 5.0, 1.8, 0.1, { serving: 50, allergens: ['fish', 'eggs'] }],
  ['red_caviar', 'Икра красная', 'Red caviar', 'fish', 252, 24.6, 17.9, 0.0, 0.0, 0.0, 4.0, 4.1, { serving: 20, allergens: ['fish'] }],
  ['sprats', 'Шпроты в масле', 'Sprats in oil', 'fish', 363, 17.4, 32.4, 0.4, 0.0, 0.0, 1.5, 6.0, { serving: 50, allergens: ['fish'] }],

  // ───── Молочные ─────
  ['ryazhenka', 'Ряженка 4%', 'Ryazhenka (baked fermented milk)', 'dairy', 67, 2.8, 4.0, 4.2, 0.0, 4.2, 0.1, 2.5, { serving: 250, density: 1.03, allergens: ['milk'] }],
  ['drinking_yogurt', 'Йогурт питьевой 1,5% с фруктами', 'Drinking yogurt with fruit', 'dairy', 71, 2.8, 1.5, 11.5, 0.0, 11.0, 0.1, 1.0, { serving: 270, density: 1.04, allergens: ['milk'] }],
  ['curd_snack', 'Творожный сырок глазированный', 'Glazed curd snack', 'dairy', 407, 8.5, 27.8, 31.5, 0.0, 30.0, 0.2, 18.0, { serving: 45, servingLabel: 'шт.', allergens: ['milk'] }],
  ['processed_cheese', 'Сыр плавленый', 'Processed cheese', 'dairy', 257, 16.0, 19.0, 5.0, 0.0, 4.0, 2.5, 12.0, { serving: 30, allergens: ['milk'] }],
  ['cream_cheese', 'Сыр творожный сливочный', 'Cream cheese', 'dairy', 250, 6.0, 24.0, 3.0, 0.0, 3.0, 0.8, 15.0, { serving: 30, allergens: ['milk'] }],
  ['adyghe_cheese', 'Сыр адыгейский', 'Adyghe cheese', 'dairy', 264, 19.8, 19.8, 1.5, 0.0, 1.5, 1.5, 12.0, { serving: 50, allergens: ['milk'] }],
  ['condensed_milk', 'Молоко сгущённое с сахаром', 'Sweetened condensed milk', 'dairy', 320, 7.2, 8.5, 56.0, 0.0, 56.0, 0.3, 5.5, { serving: 20, allergens: ['milk'] }],
  ['ice_cream_plombir', 'Мороженое пломбир', 'Plombir ice cream', 'sweets', 227, 3.2, 15.0, 20.8, 0.0, 20.0, 0.1, 9.5, { serving: 80, allergens: ['milk'] }],
  ['whey_protein', 'Протеин сывороточный (в среднем)', 'Whey protein powder', 'dairy', 380, 75.0, 6.0, 8.0, 0.5, 5.0, 0.6, 3.5, { serving: 30, servingLabel: 'мерная ложка', allergens: ['milk'] }],
  ['casein_protein', 'Протеин казеиновый (в среднем)', 'Casein protein powder', 'dairy', 360, 78.0, 2.0, 6.0, 0.5, 3.0, 0.8, 1.2, { serving: 30, servingLabel: 'мерная ложка', allergens: ['milk'] }],
  ['almond_milk', 'Миндальное молоко без сахара', 'Almond milk, unsweetened', 'drinks', 15, 0.6, 1.2, 0.3, 0.2, 0.0, 0.1, 0.1, { serving: 250, density: 1.0, allergens: ['nuts'] }],

  // ───── Овощи и соленья ─────
  ['radish', 'Редис', 'Radish', 'vegetables', 16, 0.7, 0.1, 3.4, 1.6, 1.9, 0.1, 0.0, { serving: 100 }],
  ['sauerkraut', 'Капуста квашеная', 'Sauerkraut', 'vegetables', 19, 0.9, 0.1, 4.3, 2.9, 1.8, 1.7, 0.0, { serving: 100 }],
  ['pickled_cucumbers', 'Огурцы солёные', 'Pickled cucumbers', 'vegetables', 12, 0.5, 0.3, 2.3, 1.0, 1.1, 2.4, 0.1, { serving: 100 }],
  ['canned_peas', 'Горошек зелёный консервированный', 'Canned green peas', 'legumes', 69, 4.4, 0.4, 12.6, 4.1, 3.2, 0.7, 0.1, { serving: 80 }],
  ['canned_corn', 'Кукуруза консервированная', 'Canned sweet corn', 'vegetables', 67, 2.3, 1.0, 13.5, 1.8, 3.5, 0.5, 0.2, { serving: 80 }],
  ['squash_caviar', 'Икра кабачковая', 'Squash caviar spread', 'vegetables', 97, 1.2, 7.0, 7.4, 1.5, 4.0, 1.2, 0.8, { serving: 50 }],
  ['olives_green', 'Оливки зелёные', 'Green olives', 'vegetables', 145, 1.0, 15.3, 3.8, 3.3, 0.5, 3.9, 2.0, { serving: 30 }],
  ['olives_black', 'Маслины', 'Black olives', 'vegetables', 115, 0.8, 10.7, 6.3, 3.2, 0.0, 1.8, 1.4, { serving: 30 }],
  ['frozen_veg_mix', 'Овощная смесь замороженная', 'Frozen mixed vegetables', 'vegetables', 65, 2.9, 0.5, 13.0, 4.0, 3.1, 0.1, 0.1, { serving: 150 }],

  // ───── Фрукты и ягоды ─────
  ['persimmon', 'Хурма', 'Persimmon', 'fruits', 70, 0.6, 0.2, 18.6, 3.6, 12.5, 0.0, 0.0, { serving: 170, servingLabel: 'шт.' }],
  ['mandarin', 'Мандарин', 'Mandarin', 'fruits', 53, 0.8, 0.3, 13.3, 1.8, 10.6, 0.0, 0.0, { serving: 80, servingLabel: 'шт.' }],
  ['watermelon', 'Арбуз', 'Watermelon', 'fruits', 30, 0.6, 0.2, 7.6, 0.4, 6.2, 0.0, 0.0, { serving: 300 }],
  ['melon', 'Дыня', 'Melon', 'fruits', 34, 0.8, 0.2, 8.2, 0.9, 7.9, 0.0, 0.1, { serving: 200 }],
  ['peach', 'Персик', 'Peach', 'fruits', 39, 0.9, 0.3, 9.5, 1.5, 8.4, 0.0, 0.0, { serving: 150, servingLabel: 'шт.' }],
  ['cherry', 'Вишня', 'Sour cherry', 'fruits', 50, 1.0, 0.3, 12.2, 1.6, 8.5, 0.0, 0.1, { serving: 100 }],
  ['sweet_cherry', 'Черешня', 'Sweet cherry', 'fruits', 63, 1.1, 0.2, 16.0, 2.1, 12.8, 0.0, 0.0, { serving: 100 }],
  ['plum', 'Слива', 'Plum', 'fruits', 46, 0.7, 0.3, 11.4, 1.4, 9.9, 0.0, 0.0, { serving: 100 }],
  ['grapefruit', 'Грейпфрут', 'Grapefruit', 'fruits', 42, 0.8, 0.1, 10.7, 1.6, 6.9, 0.0, 0.0, { serving: 200 }],
  ['pineapple', 'Ананас', 'Pineapple', 'fruits', 50, 0.5, 0.1, 13.1, 1.4, 9.9, 0.0, 0.0, { serving: 150 }],
  ['cranberry', 'Клюква', 'Cranberry', 'fruits', 46, 0.5, 0.1, 12.0, 3.6, 4.3, 0.0, 0.0, { serving: 50 }],
  ['blackcurrant', 'Смородина чёрная', 'Blackcurrant', 'fruits', 63, 1.4, 0.4, 15.4, 4.8, null, 0.0, 0.0, { serving: 100 }],

  // ───── Сладости и снеки ─────
  ['milk_chocolate', 'Шоколад молочный', 'Milk chocolate', 'sweets', 535, 7.6, 29.7, 59.4, 3.4, 51.5, 0.2, 18.5, { serving: 25, allergens: ['milk', 'soy'] }],
  ['zefir', 'Зефир', 'Zefir (marshmallow)', 'sweets', 326, 0.8, 0.1, 79.8, 0.6, 70.0, 0.1, 0.0, { serving: 35, servingLabel: 'шт.' }],
  ['marmalade', 'Мармелад', 'Fruit jelly candy', 'sweets', 321, 0.1, 0.0, 79.4, 0.5, 70.0, 0.0, 0.0, { serving: 30 }],
  ['halva', 'Халва подсолнечная', 'Sunflower halva', 'sweets', 516, 11.6, 29.7, 54.0, 3.0, 45.0, 0.2, 3.5, { serving: 30 }],
  ['wafers', 'Вафли', 'Wafers', 'sweets', 530, 4.5, 30.0, 61.0, 1.5, 35.0, 0.3, 18.0, { serving: 30, allergens: ['gluten', 'milk', 'soy'] }],
  ['oat_cookies', 'Печенье овсяное', 'Oatmeal cookies', 'sweets', 437, 6.5, 14.4, 71.8, 2.8, 30.0, 0.6, 5.0, { serving: 30, allergens: ['gluten', 'eggs'] }],
  ['potato_chips', 'Чипсы картофельные', 'Potato chips', 'sweets', 536, 6.6, 34.6, 52.9, 4.4, 0.4, 1.3, 3.4, { serving: 30 }],
  ['protein_bar', 'Протеиновый батончик (в среднем)', 'Protein bar', 'sweets', 350, 30.0, 10.0, 35.0, 8.0, 5.0, 0.5, 5.0, { serving: 60, servingLabel: 'шт.', allergens: ['milk', 'soy'] }],
  ['jam', 'Варенье', 'Jam', 'sweets', 265, 0.4, 0.1, 68.0, 0.8, 60.0, 0.0, 0.0, { serving: 20 }],

  // ───── Масла, соусы ─────
  ['coconut_oil', 'Масло кокосовое', 'Coconut oil', 'fats', 892, 0.0, 99.1, 0.0, 0.0, 0.0, 0.0, 82.5, { serving: 10 }],
  ['ghee', 'Масло топлёное', 'Ghee', 'fats', 892, 0.2, 99.0, 0.0, 0.0, 0.0, 0.0, 61.9, { serving: 10, allergens: ['milk'] }],
  ['adjika', 'Аджика', 'Adjika', 'condiments', 59, 1.0, 3.7, 5.8, 1.5, 3.5, 3.5, 0.5, { serving: 15 }],
  ['tkemali', 'Соус ткемали', 'Tkemali plum sauce', 'condiments', 90, 0.5, 0.1, 22.0, 1.0, 18.0, 1.5, 0.0, { serving: 20 }],
  ['pesto', 'Соус песто', 'Pesto', 'condiments', 418, 5.0, 42.0, 4.0, 1.5, 1.0, 2.5, 7.0, { serving: 15, allergens: ['milk', 'nuts'] }],

  // ───── Напитки ─────
  ['kvass', 'Квас', 'Kvass', 'drinks', 27, 0.2, 0.0, 5.2, 0.0, 4.0, 0.0, 0.0, { serving: 500, density: 1.01, allergens: ['gluten'] }],
  ['beer_light', 'Пиво светлое 4,5%', 'Lager beer', 'drinks', 43, 0.5, 0.0, 3.6, 0.0, 0.0, 0.0, 0.0, { serving: 500, density: 1.01, allergens: ['gluten'] }],
  ['wine_red_dry', 'Вино красное сухое', 'Dry red wine', 'drinks', 85, 0.1, 0.0, 2.6, 0.0, 0.6, 0.0, 0.0, { serving: 150, density: 0.99 }],
  ['apple_juice', 'Сок яблочный', 'Apple juice', 'drinks', 46, 0.1, 0.1, 11.3, 0.2, 9.6, 0.0, 0.0, { serving: 250, density: 1.04 }],
  ['berry_mors', 'Морс ягодный', 'Berry mors drink', 'drinks', 41, 0.1, 0.0, 10.0, 0.1, 9.5, 0.0, 0.0, { serving: 250, density: 1.03 }],
  ['energy_drink', 'Энергетический напиток', 'Energy drink', 'drinks', 45, 0.0, 0.0, 11.0, 0.0, 11.0, 0.2, 0.0, { serving: 450, density: 1.04 }],
  ['latte', 'Кофе латте на молоке 2,5%', 'Caffe latte', 'drinks', 49, 2.6, 2.1, 4.7, 0.0, 4.7, 0.1, 1.3, { serving: 300, density: 1.03, allergens: ['milk'] }],
  ['cappuccino', 'Капучино на молоке 2,5%', 'Cappuccino', 'drinks', 38, 2.0, 1.6, 3.6, 0.0, 3.6, 0.1, 1.0, { serving: 250, density: 1.03, allergens: ['milk'] }],
];
