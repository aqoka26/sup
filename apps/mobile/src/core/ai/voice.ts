import type { VoiceCommand } from '@volt/validation';
import type { ApiClient } from '../api/client';
import { normalizeSearch } from '../training/catalog';
import type { WorkoutRecord } from '../training/workout';

/** Отправляет запись команды на разбор. Аудио на сервере не сохраняется. */
export function parseVoice(
  api: ApiClient,
  bytes: Uint8Array<ArrayBuffer>,
  contentType: 'audio/aac' | 'audio/mp4',
  screen: Record<string, unknown>,
): Promise<VoiceCommand> {
  return api.request<VoiceCommand>('POST', '/ai/voice', {
    rawBody: { bytes, contentType },
    headers: { 'X-Voice-Screen': encodeURIComponent(JSON.stringify(screen)).slice(0, 3900) },
    timeoutMs: 60_000,
  });
}

export interface VoiceSetPlan {
  sessionExerciseId: string;
  setId: string;
  exerciseName: string;
  setNumber: number;
  weightKg: number | null;
  reps: number;
  restSec: number | null;
}

/**
 * Куда записать подход из голосовой команды: названное упражнение (по совпадению слов) или
 * текущее — первое с невыполненным подходом. Подход — первый невыполненный; если все выполнены,
 * записать некуда (пользователь добавит подход вручную).
 */
export function planVoiceSet(
  w: WorkoutRecord,
  names: ReadonlyMap<string, string>,
  cmd: Pick<VoiceCommand, 'exercise' | 'weightKg' | 'reps' | 'restSec'>,
): VoiceSetPlan | { error: string } {
  if (cmd.reps === null) return { error: 'Не расслышал количество повторений' };
  const nameOf = (exerciseId: string) => names.get(exerciseId) ?? exerciseId;
  let target = w.exercises.find((e) => e.sets.some((s) => !s.completed)) ?? null;
  if (cmd.exercise) {
    const words = normalizeSearch(cmd.exercise)
      .split(' ')
      .filter((x) => x.length >= 3);
    const scored = w.exercises
      .map((e) => {
        const n = normalizeSearch(nameOf(e.exerciseId));
        return {
          e,
          score: words.filter((x) => n.includes(x.slice(0, Math.max(3, x.length - 2)))).length,
        };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);
    if (scored[0]) target = scored[0].e;
    else return { error: `Упражнения «${cmd.exercise}» нет в этой тренировке` };
  }
  if (!target) return { error: 'Все подходы уже выполнены' };
  const set = target.sets.find((s) => !s.completed);
  if (!set) return { error: `В упражнении «${nameOf(target.exerciseId)}» все подходы выполнены` };
  return {
    sessionExerciseId: target.id,
    setId: set.id,
    exerciseName: nameOf(target.exerciseId),
    setNumber: set.setIndex + 1,
    weightKg: cmd.weightKg ?? set.weightKg,
    reps: cmd.reps,
    restSec: cmd.restSec ?? target.restSec,
  };
}
