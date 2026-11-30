/**
 * @volt/types — доменные типы VOLT FIT AI, общие для мобильного приложения,
 * Workers API и административной панели.
 *
 * Значения перечислений совпадают с CHECK-ограничениями в migrations/d1 и migrations/sqlite.
 */

export type UUID = string;
/** ISO-8601 UTC timestamp, например 2026-11-27T21:20:49.000Z */
export type IsoTimestamp = string;
/** Локальная дата пользователя в формате YYYY-MM-DD (без часового пояса). */
export type LocalDate = string;

// ───────────────────────── Аккаунты ─────────────────────────

export const USER_ROLES = ['guest', 'user', 'moderator', 'admin', 'owner'] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const AUTH_PROVIDERS = ['google', 'email'] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

export const USER_STATUSES = ['active', 'blocked', 'pending_deletion'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

/** Параметр пола, используемый только для формулы BMR Миффлина — Сан Жеора. */
export const BMR_SEX_VALUES = ['male', 'female'] as const;
export type BmrSex = (typeof BMR_SEX_VALUES)[number];

export const ACTIVITY_LEVELS = ['minimal', 'light', 'moderate', 'high', 'very_high'] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];

export const EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced'] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];

export const GOAL_TYPES = [
  'muscle_gain',
  'fat_loss',
  'recomposition',
  'maintenance',
  'strength',
  'endurance',
  'general_health',
] as const;
export type GoalType = (typeof GOAL_TYPES)[number];

export const TRAINING_LOCATIONS = ['home', 'gym', 'outdoor', 'mixed'] as const;
export type TrainingLocation = (typeof TRAINING_LOCATIONS)[number];

export const UNIT_SYSTEMS = ['metric', 'imperial'] as const;
export type UnitSystem = (typeof UNIT_SYSTEMS)[number];

export const LOCALES = ['ru', 'en'] as const;
export type Locale = (typeof LOCALES)[number];

export interface Profile {
  userId: UUID;
  displayName: string;
  birthDate: LocalDate | null;
  bmrSex: BmrSex | null;
  heightCm: number | null;
  currentWeightKg: number | null;
  targetWeightKg: number | null;
  activityLevel: ActivityLevel | null;
  experienceLevel: ExperienceLevel | null;
  trainingLocation: TrainingLocation | null;
  trainingDaysPerWeek: number | null;
  sessionDurationMin: number | null;
  equipment: string[];
  foodPreferences: string[];
  allergies: string[];
  dietaryRestrictions: string[];
  injuries: string[];
  sleepTargetHours: number | null;
  unitSystem: UnitSystem;
  locale: Locale;
  timezone: string;
  onboardingCompletedAt: IsoTimestamp | null;
  version: number;
  updatedAt: IsoTimestamp;
}

export interface NutritionTargets {
  calories: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
  waterMl: number;
}

export interface UserGoal {
  id: UUID;
  userId: UUID;
  goalType: GoalType;
  targets: NutritionTargets;
  /** true, если пользователь задал калорийность вручную вместо формулы. */
  manualCalories: boolean;
  startedAt: IsoTimestamp;
  isActive: boolean;
  version: number;
}

// ───────────────────────── Синхронизация ─────────────────────────

export const SYNC_STATUSES = ['synced', 'pending', 'syncing', 'failed', 'conflict'] as const;
export type SyncStatus = (typeof SYNC_STATUSES)[number];

export const SYNC_OPERATIONS = ['upsert', 'delete'] as const;
export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

/**
 * Сущности, которые участвуют в двусторонней синхронизации.
 * Каждой соответствует таблица с колонками id, user_id, version, updated_at, deleted_at.
 */
export const SYNC_ENTITIES = [
  'profiles',
  'user_goals',
  'water_entries',
  'body_measurements',
  'user_products',
  'food_entries',
  'workout_sessions',
  'workout_session_exercises',
  'workout_sets',
  'recovery_entries',
  'supplement_entries',
  'planned_events',
] as const;
export type SyncEntity = (typeof SYNC_ENTITIES)[number];

/** Изменение, отправляемое клиентом из локального outbox. */
export interface SyncChange<TData = Record<string, unknown>> {
  /** Идемпотентный ключ изменения (UUID, генерируется на устройстве). */
  changeId: UUID;
  entity: SyncEntity;
  entityId: UUID;
  op: SyncOperation;
  /** Версия записи на сервере, на которой основано изменение (0 — новая запись). */
  baseVersion: number;
  data: TData | null;
  clientUpdatedAt: IsoTimestamp;
}

export const SYNC_RESULT_STATUSES = ['applied', 'duplicate', 'conflict', 'rejected'] as const;
export type SyncResultStatus = (typeof SYNC_RESULT_STATUSES)[number];

export interface SyncChangeResult {
  changeId: UUID;
  status: SyncResultStatus;
  /** Новая серверная версия при applied/duplicate. */
  version?: number;
  /** Текущее серверное состояние при conflict — для ручного разрешения. */
  serverRecord?: Record<string, unknown> | null;
  errorCode?: string;
  /**
   * Для conflict: server_wins — клиент принимает серверную запись (автоматически);
   * manual — сохранены обе версии, пользователь выбирает сам;
   * retry — запись изменилась во время применения, повторить позже.
   */
  resolution?: 'server_wins' | 'manual' | 'retry';
}

export interface SyncPullRecord {
  entity: SyncEntity;
  entityId: UUID;
  version: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  /** Монотонный серверный курсор (sync_changes.seq). */
  seq: number;
}

// ───────────────────────── Тренировки ─────────────────────────

export const SET_TYPES = ['warmup', 'working', 'dropset', 'failure'] as const;
export type SetType = (typeof SET_TYPES)[number];

/** Как считать нагрузку подхода в тоннаже. */
export const LOAD_TYPES = [
  'external',
  'bodyweight',
  'bodyweight_plus',
  'assisted',
  'machine',
] as const;
export type LoadType = (typeof LOAD_TYPES)[number];

export interface WorkoutSetInput {
  setType: SetType;
  loadType: LoadType;
  weightKg: number | null;
  reps: number | null;
  /** Одностороннее упражнение, выполняемое на каждую сторону. */
  unilateral?: boolean;
  completed: boolean;
  rpe?: number | null;
  rir?: number | null;
}

// ───────────────────────── Питание ─────────────────────────

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack', 'custom'] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const NUTRITION_BASES = ['per_100g', 'per_100ml', 'per_serving', 'per_package'] as const;
export type NutritionBasis = (typeof NUTRITION_BASES)[number];

/**
 * Пищевая ценность. null означает «нет данных», а не ноль.
 */
export interface Nutrients {
  calories: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
  fiberG?: number | null;
  sugarG?: number | null;
  saltG?: number | null;
  saturatedFatG?: number | null;
}

export const FOOD_UNITS = ['g', 'ml', 'serving'] as const;
export type FoodUnit = (typeof FOOD_UNITS)[number];

// ───────────────────────── Ошибки API ─────────────────────────

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    request_id: string;
    retryable: boolean;
  };
}

// ───────────────────────── Каталог тренировок ─────────────────────────

export const EXERCISE_TYPES = [
  'strength',
  'cardio',
  'mobility',
  'stretching',
  'plyometric',
  'functional',
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];

/** Как фиксируется выполнение: повторы с весом, время удержания или кардио (минуты). */
export type ExerciseTracking = 'reps' | 'time' | 'cardio';

export interface CatalogExercise {
  id: string;
  nameRu: string;
  nameEn: string;
  descriptionRu: string | null;
  primaryMuscleId: string;
  secondaryMuscleIds: string[];
  exerciseType: ExerciseType;
  loadType: LoadType;
  bodyweightFactor: number | null;
  difficulty: ExperienceLevel;
  movementPattern: string | null;
  bodyPosition: string | null;
  unilateral: boolean;
  locations: TrainingLocation[];
  equipmentIds: string[];
  steps: string[];
  tracking: ExerciseTracking;
  breathingRu: string | null;
  commonMistakes: string[];
  precautions: string[];
  alternativeIds: string[];
  updatedAt: IsoTimestamp;
}

export interface MuscleGroupRef {
  id: string;
  parentId: string | null;
  nameRu: string;
  nameEn: string;
  bodyView: 'front' | 'back' | 'both';
}

export interface EquipmentRef {
  id: string;
  nameRu: string;
  nameEn: string;
  category: string;
}

export interface ProgramExercise {
  id: string;
  exerciseId: string;
  sortOrder: number;
  workingSets: number;
  repMin: number;
  repMax: number;
  restSec: number | null;
  targetRpe: number | null;
  notes: string | null;
}

export interface ProgramDay {
  id: string;
  dayIndex: number;
  name: string;
  exercises: ProgramExercise[];
}

export interface CatalogProgram {
  id: string;
  name: string;
  description: string | null;
  splitType: string;
  goalType: GoalType | null;
  durationWeeks: number | null;
  level: ExperienceLevel | null;
  locations: TrainingLocation[];
  daysPerWeek: number;
  days: ProgramDay[];
}

export interface TrainingCatalog {
  /** Метка версии каталога: меняется при любом изменении упражнений или программ. */
  version: string;
  muscleGroups: MuscleGroupRef[];
  equipment: EquipmentRef[];
  exercises: CatalogExercise[];
  programs: CatalogProgram[];
}

// ───────────────────────── Каталог питания ─────────────────────────

export const ALLERGEN_CODES = [
  'gluten',
  'milk',
  'eggs',
  'fish',
  'crustaceans',
  'molluscs',
  'nuts',
  'peanuts',
  'soy',
  'sesame',
  'celery',
  'mustard',
] as const;
export type AllergenCode = (typeof ALLERGEN_CODES)[number];

export const PRODUCT_CATEGORIES = [
  'grains',
  'legumes',
  'dairy',
  'eggs',
  'meat',
  'fish',
  'vegetables',
  'fruits',
  'nuts',
  'fats',
  'condiments',
  'sweets',
  'drinks',
] as const;
export type ProductCategory = (typeof PRODUCT_CATEGORIES)[number];

/** Пищевая ценность на 100 г (или 100 мл для base_unit = 'ml'). null — неизвестно. */
export interface NutrientsFull {
  calories: number | null;
  proteinG: number | null;
  fatG: number | null;
  carbsG: number | null;
  fiberG: number | null;
  sugarG: number | null;
  saltG: number | null;
  saturatedFatG: number | null;
}

export type ProductSource = 'catalog' | 'open_food_facts';

/** Продукт облачного каталога (встроенный или полученный из Open Food Facts). */
export interface FoodProduct {
  id: string;
  name: string;
  nameEn: string | null;
  brand: string | null;
  category: ProductCategory | null;
  source: ProductSource;
  /** Для Open Food Facts — код товара. */
  sourceRef: string | null;
  /** Лицензия данных (для Open Food Facts — ODbL-1.0, нужна атрибуция). */
  sourceLicense: string | null;
  baseUnit: 'g' | 'ml';
  servingSize: number | null;
  servingLabel: string | null;
  packageSize: number | null;
  densityGPerMl: number | null;
  per100: NutrientsFull;
  allergens: AllergenCode[];
  ingredientsText: string | null;
  imageUrl: string | null;
  /** GTIN-14 штрихкодов товара. */
  barcodes: string[];
  /** Когда данные получены из внешнего источника. */
  fetchedAt: string | null;
  updatedAt: string;
}

export const RECIPE_TAGS = [
  'breakfast',
  'lunch',
  'dinner',
  'snack',
  'dessert',
  'budget',
  'high_protein',
  'quick',
  'vegetarian',
  'fat_loss',
  'mass_gain',
] as const;
export type RecipeTag = (typeof RECIPE_TAGS)[number];

export interface RecipeIngredient {
  productId: string | null;
  name: string;
  grams: number;
  optional: boolean;
}

export interface CatalogRecipe {
  id: string;
  title: string;
  description: string | null;
  prepTimeMin: number | null;
  difficulty: 'easy' | 'medium' | 'hard' | null;
  servings: number;
  /** Масса готового блюда, г; null — сумма масс ингредиентов. */
  cookedYieldG: number | null;
  steps: string[];
  substitutions: string[];
  tags: RecipeTag[];
  allergens: AllergenCode[];
  ingredients: RecipeIngredient[];
  updatedAt: string;
}

export interface MealTypeRef {
  id: string;
  code: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'custom';
  name: string;
  sortOrder: number;
}

export interface NutritionCatalog {
  version: string;
  mealTypes: MealTypeRef[];
  products: FoodProduct[];
  recipes: CatalogRecipe[];
}

/** Ответ поиска продукта по штрихкоду. */
export interface BarcodeLookupResult {
  product: FoodProduct;
  /** true — внешний источник недоступен, отдана сохранённая ранее копия. */
  stale: boolean;
}
