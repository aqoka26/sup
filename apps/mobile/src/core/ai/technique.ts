import type { TechniqueResult } from '@volt/validation';
import type { ApiClient } from '../api/client';

/** Задача анализа техники на сервере (видео у сервера не хранится, только у Google до анализа). */
export interface TechniqueJob {
  id: string;
  kind: 'video_technique';
  status: 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
  stage: 'processing' | 'analyzing' | null;
  params: { exerciseId: string | null; exerciseName: string | null; note: string | null };
  result: TechniqueResult | null;
  error: { code: string; message: string } | null;
  createdAt: string;
  finishedAt: string | null;
}

export const MAX_VIDEO_BYTES = 30 * 1024 * 1024;
export const MAX_VIDEO_SEC = 30;
export const POLL_INTERVAL_MS = 3000;

export const isFinished = (j: TechniqueJob) =>
  j.status === 'succeeded' || j.status === 'failed' || j.status === 'cancelled';

export function videoMime(uri: string, fromPicker?: string | null): string {
  if (fromPicker && fromPicker.startsWith('video/')) return fromPicker;
  const ext = uri.split('?')[0]!.split('.').pop()?.toLowerCase();
  return ext === 'mov'
    ? 'video/quicktime'
    : ext === 'webm'
      ? 'video/webm'
      : ext === '3gp'
        ? 'video/3gpp'
        : 'video/mp4';
}

export function startTechniqueJob(
  api: ApiClient,
  bytes: Uint8Array<ArrayBuffer>,
  contentType: string,
  opts: { exerciseId: string | null; note: string | null },
): Promise<TechniqueJob> {
  const q = new URLSearchParams();
  if (opts.exerciseId) q.set('exerciseId', opts.exerciseId);
  if (opts.note) q.set('note', opts.note);
  const qs = q.toString();
  return api.request<TechniqueJob>('POST', `/ai/video/analyze${qs ? `?${qs}` : ''}`, {
    rawBody: { bytes, contentType },
    timeoutMs: 120_000,
  });
}

/** Опрос статуса продвигает задачу: когда видео готово, запрос ждёт окончания анализа. */
export const pollTechniqueJob = (api: ApiClient, id: string) =>
  api.request<TechniqueJob>('GET', `/ai/jobs/${encodeURIComponent(id)}`, { timeoutMs: 150_000 });

export const cancelTechniqueJob = (api: ApiClient, id: string) =>
  api.request<TechniqueJob>('DELETE', `/ai/jobs/${encodeURIComponent(id)}`);

export const listTechniqueJobs = (api: ApiClient) =>
  api.get<{ items: TechniqueJob[] }>('/ai/jobs').then((r) => r.items);

export const SEVERITY_LABEL: Record<'minor' | 'moderate' | 'major', string> = {
  minor: 'Мелочь',
  moderate: 'Стоит поправить',
  major: 'Важно',
};
export const CONFIDENCE_LABEL: Record<TechniqueResult['confidence'], string> = {
  high: 'высокая',
  medium: 'средняя',
  low: 'низкая',
  insufficient: 'недостаточно данных',
};
export const QUALITY_LABEL: Record<TechniqueResult['videoQuality']['rating'], string> = {
  good: 'хорошее',
  acceptable: 'приемлемое',
  poor: 'плохое',
};
