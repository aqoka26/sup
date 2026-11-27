// Встроенные программы тренировок (каталог). Упражнение: [slug, подходы, повт. мин, повт. макс, отдых сек].
// Для упражнений на время повторы трактуются как секунды удержания/работы.

const FB_A = [
  ['goblet_squat', 3, 8, 12, 90],
  ['dumbbell_bench_press', 3, 8, 12, 90],
  ['lat_pulldown', 3, 8, 12, 90],
  ['dumbbell_romanian_deadlift', 3, 10, 12, 90],
  ['plank', 3, 30, 45, 60],
];
const FB_B = [
  ['leg_press', 3, 10, 12, 90],
  ['machine_shoulder_press', 3, 8, 12, 90],
  ['seated_cable_row', 3, 10, 12, 90],
  ['glute_bridge', 3, 12, 15, 60],
  ['dead_bug', 3, 8, 12, 60],
];
const FB_C = [
  ['dumbbell_lunge', 3, 8, 10, 90],
  ['machine_chest_press', 3, 10, 12, 90],
  ['dumbbell_row', 3, 10, 12, 90],
  ['lateral_raise', 2, 12, 15, 60],
  ['dumbbell_curl', 2, 10, 12, 60],
  ['triceps_pushdown', 2, 10, 12, 60],
];

export const PROGRAMS = [
  {
    key: 'full_body_beginner',
    name: 'Всё тело для начинающих',
    description:
      'Три тренировки в неделю на всё тело в зале. Простые упражнения, умеренный объём, обучение технике.',
    split: 'beginner',
    goal: 'general_health',
    weeks: 8,
    level: 'beginner',
    locations: ['gym'],
    days: [
      { name: 'День A', ex: FB_A },
      { name: 'День B', ex: FB_B },
      { name: 'День C', ex: FB_C },
    ],
  },
  {
    key: 'home_bodyweight',
    name: 'Дома без оборудования',
    description: 'Три тренировки в неделю с весом тела. Подходит для старта и поддержания формы.',
    split: 'home',
    goal: 'general_health',
    weeks: 6,
    level: 'beginner',
    locations: ['home', 'outdoor'],
    days: [
      {
        name: 'Всё тело 1',
        ex: [
          ['bodyweight_squat', 3, 12, 20, 60],
          ['push_up', 3, 6, 15, 60],
          ['glute_bridge', 3, 12, 20, 60],
          ['superman', 3, 10, 15, 45],
          ['plank', 3, 20, 45, 45],
        ],
      },
      {
        name: 'Всё тело 2',
        ex: [
          ['reverse_lunge', 3, 8, 12, 60],
          ['knee_push_up', 3, 8, 15, 60],
          ['donkey_kick', 3, 12, 15, 45],
          ['dead_bug', 3, 8, 12, 45],
          ['side_plank', 2, 20, 40, 45],
        ],
      },
      {
        name: 'Всё тело 3',
        ex: [
          ['jump_squat', 3, 8, 12, 75],
          ['pike_push_up', 3, 5, 10, 75],
          ['single_leg_glute_bridge', 3, 8, 12, 60],
          ['bicycle_crunch', 3, 12, 20, 45],
          ['mountain_climber', 3, 30, 45, 45],
        ],
      },
    ],
  },
  {
    key: 'home_dumbbells',
    name: 'Дома с гантелями',
    description: 'Три тренировки в неделю с парой гантелей и скамьёй. Набор силы и мышц без зала.',
    split: 'home',
    goal: 'muscle_gain',
    weeks: 8,
    level: 'intermediate',
    locations: ['home'],
    days: [
      {
        name: 'Верх',
        ex: [
          ['dumbbell_bench_press', 4, 8, 12, 90],
          ['dumbbell_row', 4, 8, 12, 90],
          ['dumbbell_shoulder_press', 3, 8, 12, 90],
          ['lateral_raise', 3, 12, 15, 60],
          ['hammer_curl', 3, 10, 12, 60],
          ['overhead_triceps_extension', 3, 10, 12, 60],
        ],
      },
      {
        name: 'Низ',
        ex: [
          ['goblet_squat', 4, 8, 12, 90],
          ['dumbbell_romanian_deadlift', 4, 8, 12, 90],
          ['bulgarian_split_squat', 3, 8, 10, 90],
          ['single_leg_glute_bridge', 3, 10, 12, 60],
          ['bodyweight_calf_raise', 3, 12, 20, 45],
        ],
      },
      {
        name: 'Всё тело',
        ex: [
          ['dumbbell_lunge', 3, 10, 12, 75],
          ['incline_dumbbell_press', 3, 8, 12, 90],
          ['dumbbell_row', 3, 10, 12, 75],
          ['reverse_dumbbell_fly', 3, 12, 15, 60],
          ['plank', 3, 30, 60, 45],
        ],
      },
    ],
  },
  {
    key: 'upper_lower',
    name: 'Верх / низ, 4 дня',
    description:
      'Четыре тренировки в неделю: две на верх тела, две на низ. Классика для набора мышц.',
    split: 'upper_lower',
    goal: 'muscle_gain',
    weeks: 10,
    level: 'intermediate',
    locations: ['gym'],
    days: [
      {
        name: 'Верх 1',
        ex: [
          ['barbell_bench_press', 4, 6, 10, 150],
          ['barbell_row', 4, 6, 10, 120],
          ['dumbbell_shoulder_press', 3, 8, 12, 90],
          ['lat_pulldown', 3, 8, 12, 90],
          ['barbell_curl', 3, 8, 12, 60],
          ['triceps_pushdown', 3, 10, 12, 60],
        ],
      },
      {
        name: 'Низ 1',
        ex: [
          ['barbell_back_squat', 4, 6, 10, 180],
          ['romanian_deadlift', 3, 8, 10, 120],
          ['leg_press', 3, 10, 12, 90],
          ['lying_leg_curl', 3, 10, 12, 60],
          ['standing_calf_raise', 4, 10, 15, 60],
        ],
      },
      {
        name: 'Верх 2',
        ex: [
          ['incline_dumbbell_press', 4, 8, 12, 120],
          ['pull_up', 4, 6, 10, 120],
          ['seated_cable_row', 3, 10, 12, 90],
          ['lateral_raise', 3, 12, 15, 60],
          ['hammer_curl', 3, 10, 12, 60],
          ['skull_crusher', 3, 10, 12, 60],
        ],
      },
      {
        name: 'Низ 2',
        ex: [
          ['deadlift', 3, 4, 6, 180],
          ['bulgarian_split_squat', 3, 8, 10, 90],
          ['hip_thrust', 3, 8, 12, 90],
          ['leg_extension', 3, 12, 15, 60],
          ['hanging_knee_raise', 3, 10, 15, 60],
        ],
      },
    ],
  },
  {
    key: 'ppl_3',
    name: 'Тяни-толкай-ноги, 3 дня',
    description: 'Жимовой, тяговый и день ног. Каждая группа мышц раз в неделю с большим объёмом.',
    split: 'push_pull_legs',
    goal: 'muscle_gain',
    weeks: 8,
    level: 'intermediate',
    locations: ['gym'],
    days: [
      {
        name: 'Жимы',
        ex: [
          ['barbell_bench_press', 4, 6, 10, 150],
          ['overhead_press', 3, 6, 10, 120],
          ['incline_dumbbell_press', 3, 8, 12, 90],
          ['lateral_raise', 3, 12, 15, 60],
          ['triceps_pushdown', 3, 10, 12, 60],
        ],
      },
      {
        name: 'Тяги',
        ex: [
          ['pull_up', 4, 6, 10, 120],
          ['barbell_row', 4, 8, 10, 120],
          ['face_pull', 3, 12, 15, 60],
          ['barbell_curl', 3, 8, 12, 60],
          ['hammer_curl', 2, 10, 12, 60],
        ],
      },
      {
        name: 'Ноги',
        ex: [
          ['barbell_back_squat', 4, 6, 10, 180],
          ['romanian_deadlift', 3, 8, 10, 120],
          ['leg_press', 3, 10, 12, 90],
          ['lying_leg_curl', 3, 10, 12, 60],
          ['standing_calf_raise', 4, 10, 15, 60],
        ],
      },
    ],
  },
  {
    key: 'ppl_6',
    name: 'Тяни-толкай-ноги, 6 дней',
    description: 'Каждая группа мышц дважды в неделю. Для опытных с хорошим восстановлением.',
    split: 'push_pull_legs',
    goal: 'muscle_gain',
    weeks: 8,
    level: 'advanced',
    locations: ['gym'],
    days: [
      {
        name: 'Жимы — сила',
        ex: [
          ['barbell_bench_press', 5, 4, 6, 180],
          ['overhead_press', 4, 5, 8, 150],
          ['dips_chest', 3, 8, 12, 90],
          ['lateral_raise', 4, 12, 15, 60],
          ['skull_crusher', 3, 8, 12, 60],
        ],
      },
      {
        name: 'Тяги — сила',
        ex: [
          ['deadlift', 4, 3, 5, 180],
          ['pull_up', 4, 6, 8, 120],
          ['barbell_row', 4, 6, 8, 120],
          ['face_pull', 3, 12, 15, 60],
          ['barbell_curl', 3, 6, 10, 60],
        ],
      },
      {
        name: 'Ноги — сила',
        ex: [
          ['barbell_back_squat', 5, 4, 6, 180],
          ['romanian_deadlift', 4, 6, 8, 150],
          ['bulgarian_split_squat', 3, 8, 10, 90],
          ['lying_leg_curl', 3, 8, 12, 60],
          ['standing_calf_raise', 4, 8, 12, 60],
        ],
      },
      {
        name: 'Жимы — объём',
        ex: [
          ['incline_dumbbell_press', 4, 8, 12, 90],
          ['dumbbell_shoulder_press', 4, 8, 12, 90],
          ['cable_crossover', 3, 12, 15, 60],
          ['cable_lateral_raise', 3, 12, 15, 60],
          ['overhead_triceps_extension', 3, 10, 15, 60],
        ],
      },
      {
        name: 'Тяги — объём',
        ex: [
          ['lat_pulldown', 4, 10, 12, 90],
          ['seated_cable_row', 4, 10, 12, 90],
          ['dumbbell_row', 3, 10, 12, 75],
          ['reverse_pec_deck', 3, 12, 15, 60],
          ['incline_dumbbell_curl', 3, 10, 12, 60],
        ],
      },
      {
        name: 'Ноги — объём',
        ex: [
          ['hack_squat', 4, 8, 12, 120],
          ['hip_thrust', 4, 8, 12, 90],
          ['leg_extension', 3, 12, 15, 60],
          ['seated_leg_curl', 3, 12, 15, 60],
          ['seated_calf_raise', 4, 12, 15, 60],
        ],
      },
    ],
  },
  {
    key: 'strength_basics',
    name: 'Базовая сила',
    description:
      'Три тренировки в неделю на основные движения: присед, жим, тяга. Малое число повторов, длинный отдых.',
    split: 'strength',
    goal: 'strength',
    weeks: 12,
    level: 'intermediate',
    locations: ['gym'],
    days: [
      {
        name: 'Тренировка A',
        ex: [
          ['barbell_back_squat', 5, 5, 5, 180],
          ['barbell_bench_press', 5, 5, 5, 180],
          ['barbell_row', 5, 5, 5, 150],
          ['plank', 3, 30, 60, 60],
        ],
      },
      {
        name: 'Тренировка B',
        ex: [
          ['barbell_back_squat', 5, 5, 5, 180],
          ['overhead_press', 5, 5, 5, 180],
          ['deadlift', 1, 5, 5, 240],
          ['chin_up', 3, 5, 8, 120],
        ],
      },
    ],
  },
  {
    key: 'fat_loss_circuit',
    name: 'Круговая для снижения жира',
    description:
      'Три круговые тренировки в неделю с короткими паузами и кардио в конце. Питание важнее тренировок — следи за калориями.',
    split: 'functional',
    goal: 'fat_loss',
    weeks: 8,
    level: 'beginner',
    locations: ['gym', 'home'],
    days: [
      {
        name: 'Круг 1',
        ex: [
          ['goblet_squat', 3, 12, 15, 45],
          ['push_up', 3, 8, 15, 45],
          ['dumbbell_row', 3, 12, 15, 45],
          ['kettlebell_swing', 3, 15, 20, 45],
          ['mountain_climber', 3, 30, 45, 45],
          ['brisk_walk', 1, 20, 30, 0],
        ],
      },
      {
        name: 'Круг 2',
        ex: [
          ['dumbbell_lunge', 3, 10, 12, 45],
          ['dumbbell_shoulder_press', 3, 10, 12, 45],
          ['glute_bridge', 3, 15, 20, 45],
          ['burpee', 3, 8, 12, 60],
          ['plank', 3, 30, 45, 45],
          ['stationary_bike', 1, 15, 25, 0],
        ],
      },
      {
        name: 'Круг 3',
        ex: [
          ['step_up', 3, 10, 12, 45],
          ['incline_push_up', 3, 10, 15, 45],
          ['band_row', 3, 12, 15, 45],
          ['jump_squat', 3, 10, 12, 60],
          ['russian_twist', 3, 16, 24, 45],
          ['jump_rope', 3, 45, 60, 45],
        ],
      },
    ],
  },
  {
    key: 'endurance_base',
    name: 'Выносливость',
    description: 'Кардио в разных режимах и силовая поддержка для бега и повседневной активности.',
    split: 'cardio',
    goal: 'endurance',
    weeks: 8,
    level: 'beginner',
    locations: ['gym', 'outdoor', 'home'],
    days: [
      {
        name: 'Ровный темп',
        ex: [
          ['outdoor_run', 1, 25, 40, 0],
          ['bodyweight_calf_raise', 3, 15, 20, 45],
          ['plank', 3, 30, 60, 45],
        ],
      },
      {
        name: 'Сила для бега',
        ex: [
          ['goblet_squat', 3, 10, 12, 75],
          ['reverse_lunge', 3, 10, 12, 60],
          ['single_leg_glute_bridge', 3, 10, 12, 60],
          ['side_plank', 3, 30, 45, 45],
          ['hamstring_stretch', 2, 30, 45, 0],
        ],
      },
      {
        name: 'Интервалы',
        ex: [
          ['jumping_jack', 2, 60, 60, 30],
          ['treadmill_run', 1, 20, 30, 0],
          ['mountain_climber', 3, 30, 30, 30],
          ['hip_flexor_stretch', 2, 30, 45, 0],
        ],
      },
    ],
  },
  {
    key: 'body_part_5',
    name: 'Сплит по группам мышц, 5 дней',
    description: 'Отдельный день на каждую группу мышц. Для опытных, цель — объём и детализация.',
    split: 'body_part',
    goal: 'muscle_gain',
    weeks: 8,
    level: 'advanced',
    locations: ['gym'],
    days: [
      {
        name: 'Грудь',
        ex: [
          ['barbell_bench_press', 4, 6, 10, 150],
          ['incline_dumbbell_press', 4, 8, 12, 90],
          ['dips_chest', 3, 8, 12, 90],
          ['pec_deck', 3, 12, 15, 60],
        ],
      },
      {
        name: 'Спина',
        ex: [
          ['deadlift', 3, 4, 6, 180],
          ['pull_up', 4, 6, 10, 120],
          ['t_bar_row', 3, 8, 10, 90],
          ['close_grip_pulldown', 3, 10, 12, 75],
          ['barbell_shrug', 3, 10, 15, 60],
        ],
      },
      {
        name: 'Ноги',
        ex: [
          ['barbell_back_squat', 4, 6, 10, 180],
          ['leg_press', 4, 10, 12, 90],
          ['romanian_deadlift', 3, 8, 10, 120],
          ['leg_extension', 3, 12, 15, 60],
          ['lying_leg_curl', 3, 12, 15, 60],
          ['standing_calf_raise', 4, 10, 15, 60],
        ],
      },
      {
        name: 'Плечи',
        ex: [
          ['overhead_press', 4, 6, 10, 120],
          ['arnold_press', 3, 8, 12, 90],
          ['lateral_raise', 4, 12, 15, 60],
          ['reverse_pec_deck', 3, 12, 15, 60],
          ['face_pull', 3, 12, 15, 60],
        ],
      },
      {
        name: 'Руки и пресс',
        ex: [
          ['close_grip_bench_press', 3, 6, 10, 120],
          ['barbell_curl', 3, 8, 12, 60],
          ['skull_crusher', 3, 8, 12, 60],
          ['incline_dumbbell_curl', 3, 10, 12, 60],
          ['cable_crunch', 3, 12, 15, 60],
          ['hanging_leg_raise', 3, 8, 12, 60],
        ],
      },
    ],
  },
];
