/** Ответы API панели. Поля из SQL-строк — в snake_case, как их отдаёт сервер. */

export type Level = 'none' | 'moderator' | 'admin' | 'owner';

export interface AdminMe {
  id: string;
  email: string | null;
  roles: string[];
  level: Level;
  mfaEnabled: boolean;
  mfaVerified: boolean;
}

export interface Dashboard {
  users: {
    total: number;
    guests: number;
    blocked: number;
    active1d: number;
    active7d: number;
    active30d: number;
    new7d: number;
    new30d: number;
  };
  ai: {
    today: { requests: number; inputTokens: number; outputTokens: number; costUsd: number };
    week: { requests: number; costUsd: number };
    byDay: { date: string; requests: number; costUsd: number }[];
  };
  jobs: Record<string, number>;
  errors: { last24h: number; last7d: number };
  catalog: {
    exercises: number;
    exercise_drafts: number;
    products: number;
    products_pending: number;
    recipes: number;
  } | null;
  pending: { deletionRequests: number; feedback: number };
}

export interface Probe {
  ok: boolean;
  ms: number;
  error?: string;
}

export interface Health {
  env: string;
  d1: Probe;
  kv: Probe;
  ai: { configured: boolean; killSwitch: boolean; gateway: boolean };
  lastCron: { at?: string; cron?: string } | null;
  rows: Record<string, number> | null;
  time: string;
}

export interface ErrorLog {
  id: string;
  request_id: string | null;
  method: string;
  route: string;
  status: number;
  code: string;
  message: string | null;
  created_at: string;
}

export interface AuditEntry {
  id: string;
  actor_id: string | null;
  actor_email: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details_json: string | null;
  request_id: string | null;
  created_at: string;
}

export interface Flag {
  key: string;
  enabled: number;
  rules_json: string | null;
  updated_by: string | null;
  updated_at: string;
}

export type FeedbackStatus = 'open' | 'in_progress' | 'closed';
export type FeedbackKind = 'bug' | 'feature' | 'content' | 'account_deletion' | 'other';

export interface Feedback {
  id: string;
  user_id: string | null;
  user_email: string | null;
  kind: FeedbackKind;
  message: string;
  contact_email: string | null;
  status: FeedbackStatus;
  created_at: string;
  updated_at: string;
}

export interface UserListItem {
  id: string;
  email: string | null;
  emailVerified: boolean;
  status: string;
  isGuest: boolean;
  roles: string[];
  createdAt: string;
  lastSeenAt: string | null;
}

export interface UserLimits {
  dailyRequests: number | null;
  dailyPhotoAnalyses: number | null;
  dailyVideoAnalyses: number | null;
  dailyBudgetMicros: number | null;
  monthlyBudgetMicros: number | null;
}

export interface AiLimits {
  dailyRequests: number;
  dailyPhotoAnalyses: number;
  dailyVideoAnalyses: number;
  dailyBudgetMicros: number;
  monthlyBudgetMicros: number;
  maxConcurrentJobs: number;
}

export interface UserDetail extends UserListItem {
  counts: Record<string, number> | null;
  mfaEnabled: boolean;
  aiLimits: UserLimits | null;
  defaultLimits: AiLimits;
  aiUsage30d: Record<string, number>;
  sessions: {
    id: string;
    platform: string | null;
    device_name: string | null;
    created_at: string;
    last_used_at: string | null;
  }[];
}

export interface Muscle {
  id: string;
  name_ru: string;
  body_view: string | null;
}
export interface Equipment {
  id: string;
  name_ru: string;
  category: string | null;
}

export type ExerciseStatus = 'draft' | 'published' | 'archived';

export interface ExerciseListItem {
  id: string;
  name_ru: string;
  name_en: string;
  primary_muscle_id: string;
  difficulty: string;
  status: ExerciseStatus;
  updated_at: string;
  translated: number;
  media: number;
}

export interface ExerciseInput {
  nameRu: string;
  nameEn: string;
  descriptionRu: string | null;
  descriptionEn: string | null;
  primaryMuscleId: string;
  secondaryMuscleIds: string[];
  equipmentIds: string[];
  exerciseType: string;
  loadType: string;
  bodyweightFactor: number | null;
  difficulty: string;
  movementPattern: string | null;
  bodyPosition: string | null;
  unilateral: boolean;
  locations: string[];
  steps: string[];
  tracking: string;
  breathingRu: string | null;
  commonMistakes: string[];
  precautions: string[];
}

export interface ExerciseMedia {
  id: string;
  media_file_id: string;
  kind: string;
  license: string;
  attribution: string | null;
}

export interface ExerciseDetail extends ExerciseInput {
  id: string;
  slug: string;
  status: ExerciseStatus;
  version: number;
  updatedAt: string;
  media: ExerciseMedia[];
}

export interface ProductRow {
  id: string;
  name: string;
  brand: string | null;
  source: string;
  source_license: string | null;
  base_unit: string;
  moderation_status: 'pending' | 'approved' | 'rejected';
  updated_at: string;
  calories: number | null;
  protein_g: number | null;
  fat_g: number | null;
  carbs_g: number | null;
  check: string[];
}

export interface RecipeRow {
  id: string;
  title_ru: string;
  title_en: string | null;
  difficulty: string | null;
  prep_time_min: number | null;
  servings: number | null;
  status: ExerciseStatus;
  updated_at: string;
}

export interface ModelConfig {
  task: string;
  model_id: string;
  input_price_micros: number;
  output_price_micros: number;
  enabled: number;
  updated_at: string;
}

export interface AiSettings {
  models: ModelConfig[];
  envOverrides: { chat: string | null; vision: string | null };
  builtinModel: string;
  limits: AiLimits;
  fallbackLimits: AiLimits;
  killSwitch: boolean;
  globalDailyBudgetMicros: number;
}

export interface AiUsage {
  from: string;
  byDay: {
    date: string;
    requests: number;
    input_tokens: number;
    output_tokens: number;
    cost_micros: number;
    users: number;
  }[];
  byFeature: { feature: string; requests: number; cost_micros: number }[];
  byModel: { model: string; requests: number; input_tokens: number; output_tokens: number }[];
}

export interface PromptVersionMeta {
  id: string;
  version: number;
  is_active: number;
  created_at: string;
  created_by_email?: string | null;
  length?: number;
}

export interface PromptSummary {
  key: string;
  builtinLength: number;
  activeVersion: number | null;
  versions: PromptVersionMeta[];
}

export interface PromptDetail {
  key: string;
  builtin: string;
  versions: (PromptVersionMeta & { content: string })[];
}

export interface PromptTest {
  model: string;
  ms: number;
  text: string;
  finishReason: string | null;
}
