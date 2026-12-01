import type { PromptOverrides } from './prompt-store';
import type { TechniqueResult } from '@volt/validation';
import { ApiError } from '../errors';
import { commitUsage, releaseUsage, reserveUsage, type ModelChoice } from './budget';
import { GeminiError, type GeminiClient } from './gemini';
import { analyzeTechniqueVideo } from './video';

/**
 * Асинхронная задача анализа видео. Видео загружается во временное хранилище Gemini при создании
 * задачи; дальше задачу продвигают запросы статуса (GET /ai/jobs/:id): пока Google обрабатывает
 * видео — «в очереди», затем один из запросов забирает задачу и выполняет анализ. Наш сервер
 * видео не хранит; файл у Google удаляется сразу после анализа или отмены.
 */

export type JobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';

export interface JobView {
  id: string;
  kind: 'video_technique';
  status: JobStatus;
  /** Что происходит сейчас: обработка видео у Google или анализ моделью. */
  stage: 'processing' | 'analyzing' | null;
  params: VideoJobParams;
  result: TechniqueResult | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export interface VideoJobParams {
  exerciseId: string | null;
  exerciseName: string | null;
  note: string | null;
  mimeType: string;
}

interface JobRow {
  id: string;
  user_id: string;
  kind: string;
  status: JobStatus;
  input_media_id: string | null;
  result_json: string | null;
  error_code: string | null;
  attempts: number;
  usage_id: string | null;
  params_json: string | null;
  model: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

/** Анализ, который идёт дольше, считается оборвавшимся (Worker завершился, клиент ушёл). */
export const RUNNING_STALE_MS = 3 * 60_000;
/** Если Google не обработал видео за это время, задача завершается ошибкой. */
export const QUEUED_STALE_MS = 10 * 60_000;

const ERROR_TEXT: Record<string, string> = {
  AI_UNAVAILABLE: 'Не удалось проанализировать видео, попробуй ещё раз',
  AI_BLOCKED: 'Видео не прошло проверку безопасности модели',
  VIDEO_REJECTED: 'Google не смог обработать видео. Попробуй снять заново в приложении',
  TIMEOUT: 'Анализ занял слишком много времени, попробуй ещё раз',
};

function view(row: JobRow, stage: JobView['stage'] = null): JobView {
  let params: VideoJobParams = { exerciseId: null, exerciseName: null, note: null, mimeType: '' };
  try {
    if (row.params_json) params = JSON.parse(row.params_json) as VideoJobParams;
  } catch {
    // повреждённые параметры не мешают показать статус
  }
  let result: TechniqueResult | null = null;
  try {
    if (row.result_json) result = JSON.parse(row.result_json) as TechniqueResult;
  } catch {
    result = null;
  }
  return {
    id: row.id,
    kind: 'video_technique',
    status: row.status,
    stage:
      stage ??
      (row.status === 'running' ? 'analyzing' : row.status === 'queued' ? 'processing' : null),
    params,
    result,
    error: row.error_code
      ? { code: row.error_code, message: ERROR_TEXT[row.error_code] ?? ERROR_TEXT.AI_UNAVAILABLE! }
      : null,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  };
}

async function load(db: D1Database, userId: string, id: string): Promise<JobRow> {
  const row = await db
    .prepare('SELECT * FROM ai_jobs WHERE id = ? AND user_id = ?')
    .bind(id, userId)
    .first<JobRow>();
  if (!row) throw new ApiError('NOT_FOUND');
  return row;
}

export async function listJobs(db: D1Database, userId: string): Promise<JobView[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM ai_jobs WHERE user_id = ? AND kind = 'video_technique'
       ORDER BY created_at DESC LIMIT 20`,
    )
    .bind(userId)
    .all<JobRow>();
  return results.map((r) => view(r));
}

/**
 * Создание задачи: резерв лимита, загрузка видео в Gemini, запись задачи. Если загрузка
 * не удалась, резерв снимается и лимит не тратится.
 */
export async function createVideoJob(opts: {
  db: D1Database;
  client: GeminiClient;
  userId: string;
  choice: ModelChoice;
  video: Uint8Array<ArrayBuffer>;
  params: VideoJobParams;
  now: Date;
}): Promise<JobView> {
  const reservation = await reserveUsage(
    opts.db,
    opts.userId,
    'video_technique',
    opts.choice,
    opts.now,
  );
  const id = crypto.randomUUID();
  let fileName: string;
  try {
    const file = await opts.client.uploadFile(
      opts.video,
      opts.params.mimeType,
      `technique-${id}`,
      AbortSignal.timeout(60_000),
    );
    fileName = file.name;
  } catch (err) {
    await releaseUsage(opts.db, reservation, new Date());
    throw err;
  }
  const at = opts.now.toISOString();
  await opts.db
    .prepare(
      `INSERT INTO ai_jobs (id, user_id, kind, status, input_media_id, usage_id, params_json, model,
         attempts, created_at, updated_at)
       VALUES (?, ?, 'video_technique', 'queued', ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(
      id,
      opts.userId,
      fileName,
      reservation.id,
      JSON.stringify(opts.params),
      opts.choice.model,
      at,
      at,
    )
    .run();
  return view(await load(opts.db, opts.userId, id));
}

/** Финал задачи: статус, результат, расход лимита и удаление видео у Google. */
async function finish(
  db: D1Database,
  client: GeminiClient,
  row: JobRow,
  from: JobStatus,
  to: 'succeeded' | 'failed' | 'cancelled',
  extra: { result?: TechniqueResult; errorCode?: string },
  now: Date,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE ai_jobs SET status = ?, result_json = ?, error_code = ?, input_media_id = NULL,
         updated_at = ?, finished_at = ? WHERE id = ? AND status = ?`,
    )
    .bind(
      to,
      extra.result ? JSON.stringify(extra.result) : null,
      extra.errorCode ?? null,
      now.toISOString(),
      now.toISOString(),
      row.id,
      from,
    )
    .run();
  if (row.input_media_id) await client.deleteFile(row.input_media_id);
  if (to !== 'succeeded' && row.usage_id) await releaseUsage(db, { id: row.usage_id }, now);
  return res.meta.changes > 0;
}

function errorCode(err: unknown): string {
  if (err instanceof ApiError) return err.code === 'AI_BLOCKED' ? 'AI_BLOCKED' : 'AI_UNAVAILABLE';
  if (err instanceof DOMException && err.name === 'TimeoutError') return 'TIMEOUT';
  if (err instanceof GeminiError) return 'AI_UNAVAILABLE';
  return 'AI_UNAVAILABLE';
}

/**
 * Продвигает задачу на шаг и возвращает её состояние. Анализ выполняет только тот запрос,
 * который атомарно перевёл задачу queued → running; остальные видят «идёт анализ».
 */
export async function advanceJob(opts: {
  db: D1Database;
  client: GeminiClient;
  userId: string;
  id: string;
  choice: ModelChoice;
  fallbackModels: string[];
  injuries: () => Promise<string[]>;
  now: () => Date;
  prompts?: PromptOverrides;
}): Promise<JobView> {
  const { db, client } = opts;
  const row = await load(db, opts.userId, opts.id);
  const age = (ts: string) => opts.now().getTime() - Date.parse(ts);

  if (row.status === 'running') {
    if (age(row.updated_at) > RUNNING_STALE_MS)
      await finish(db, client, row, 'running', 'failed', { errorCode: 'TIMEOUT' }, opts.now());
    return view(await load(db, opts.userId, opts.id));
  }
  if (row.status !== 'queued' || !row.input_media_id) return view(row);
  if (age(row.created_at) > QUEUED_STALE_MS) {
    await finish(db, client, row, 'queued', 'failed', { errorCode: 'TIMEOUT' }, opts.now());
    return view(await load(db, opts.userId, opts.id));
  }

  const file = await client.getFile(row.input_media_id).catch((err: unknown) => {
    if (err instanceof GeminiError && (err.status === 404 || err.status === 403)) return null;
    throw err;
  });
  if (!file || file.state === 'FAILED') {
    await finish(db, client, row, 'queued', 'failed', { errorCode: 'VIDEO_REJECTED' }, opts.now());
    return view(await load(db, opts.userId, opts.id));
  }
  if (file.state !== 'ACTIVE') return view(row, 'processing');

  const claim = await db
    .prepare(
      `UPDATE ai_jobs SET status = 'running', attempts = attempts + 1, updated_at = ?
       WHERE id = ? AND status = 'queued'`,
    )
    .bind(opts.now().toISOString(), row.id)
    .run();
  if (!claim.meta.changes) return view(await load(db, opts.userId, opts.id));

  const params = view(row).params;
  try {
    const out = await analyzeTechniqueVideo({
      client,
      models: [...new Set([row.model ?? opts.choice.model, ...opts.fallbackModels])],
      fileUri: file.uri,
      mimeType: file.mimeType || params.mimeType,
      exercise: params.exerciseName,
      note: params.note,
      injuries: await opts.injuries(),
      prompts: opts.prompts,
    });
    const done = await finish(
      db,
      client,
      row,
      'running',
      'succeeded',
      { result: out.result },
      opts.now(),
    );
    // Токены потрачены, даже если пользователь успел отменить задачу.
    if (row.usage_id)
      await commitUsage(db, { id: row.usage_id }, out.usage, opts.choice, opts.now());
    if (!done) return view(await load(db, opts.userId, opts.id));
  } catch (err) {
    console.error('video job', row.id, err);
    await finish(db, client, row, 'running', 'failed', { errorCode: errorCode(err) }, opts.now());
  }
  return view(await load(db, opts.userId, opts.id));
}

/** Отмена задачи в очереди или в работе. Завершённую задачу отменить нельзя. */
export async function cancelJob(
  db: D1Database,
  client: GeminiClient,
  userId: string,
  id: string,
  now: Date,
): Promise<JobView> {
  const row = await load(db, userId, id);
  if (row.status === 'queued' || row.status === 'running')
    await finish(db, client, row, row.status, 'cancelled', {}, now);
  return view(await load(db, userId, id));
}
