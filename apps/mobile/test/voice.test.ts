import { describe, expect, it } from 'vitest';
import { planVoiceSet } from '../src/core/ai/voice';
import type { SessionExerciseRecord, SetRecord, WorkoutRecord } from '../src/core/training/workout';

const set = (
  id: string,
  setIndex: number,
  completed: boolean,
  weightKg: number | null = 60,
): SetRecord => ({
  id,
  setIndex,
  setType: 'working',
  loadType: 'external',
  weightKg,
  reps: 8,
  durationSec: null,
  rpe: null,
  unilateral: false,
  completed,
  completedAt: completed ? '2026-12-01T10:00:00.000Z' : null,
});

const exercise = (id: string, exerciseId: string, sets: SetRecord[]): SessionExerciseRecord => ({
  id,
  exerciseId,
  sortOrder: 0,
  repMin: 6,
  repMax: 10,
  restSec: 120,
  notes: null,
  sets,
});

const workout = (exercises: SessionExerciseRecord[]): WorkoutRecord => ({
  id: 'w1',
  name: 'Тест',
  status: 'active',
  programDayId: null,
  localDate: '2026-12-01',
  startedAt: '2026-12-01T09:00:00.000Z',
  finishedAt: null,
  pausedTotalMs: 0,
  perceivedDifficulty: null,
  bodyweightKg: null,
  notes: null,
  rest: null,
  exercises,
});

const names = new Map([
  ['bench', 'Жим штанги лёжа'],
  ['squat', 'Приседания со штангой'],
]);
const cmd = { exercise: null, weightKg: 80, reps: 8, restSec: null };

describe('planVoiceSet', () => {
  const w = workout([
    exercise('se1', 'bench', [set('a1', 0, true), set('a2', 1, false)]),
    exercise('se2', 'squat', [set('b1', 0, false, 100), set('b2', 1, false)]),
  ]);

  it('пишет в первый невыполненный подход текущего упражнения', () => {
    expect(planVoiceSet(w, names, cmd)).toEqual({
      sessionExerciseId: 'se1',
      setId: 'a2',
      exerciseName: 'Жим штанги лёжа',
      setNumber: 2,
      weightKg: 80,
      reps: 8,
      restSec: 120,
    });
  });

  it('находит названное упражнение по словам в другом падеже', () => {
    const p = planVoiceSet(w, names, { ...cmd, exercise: 'приседание', weightKg: null });
    expect(p).toMatchObject({ sessionExerciseId: 'se2', setId: 'b1', weightKg: 100 });
  });

  it('без повторений и с чужим упражнением возвращает ошибку', () => {
    expect(planVoiceSet(w, names, { ...cmd, reps: null })).toHaveProperty('error');
    expect(planVoiceSet(w, names, { ...cmd, exercise: 'становая тяга' })).toEqual({
      error: 'Упражнения «становая тяга» нет в этой тренировке',
    });
  });

  it('если все подходы выполнены, записать некуда', () => {
    const done = workout([exercise('se1', 'bench', [set('a1', 0, true)])]);
    expect(planVoiceSet(done, names, cmd)).toEqual({ error: 'Все подходы уже выполнены' });
    expect(planVoiceSet(done, names, { ...cmd, exercise: 'жим лёжа' })).toHaveProperty('error');
  });
});

describe('technique video helpers', () => {
  it('detects the video type from the picker or the file extension', async () => {
    const { videoMime, isFinished } = await import('../src/core/ai/technique');
    expect(videoMime('file:///a/b.mov')).toBe('video/quicktime');
    expect(videoMime('file:///a/b.mp4?x=1')).toBe('video/mp4');
    expect(videoMime('content://media/123', 'video/3gpp')).toBe('video/3gpp');
    expect(videoMime('file:///a/b', 'image/jpeg')).toBe('video/mp4');
    const job = { status: 'running' } as Parameters<typeof isFinished>[0];
    expect(isFinished(job)).toBe(false);
    expect(isFinished({ ...job, status: 'cancelled' })).toBe(true);
  });
});

describe('fridge product list', () => {
  it('adds comma or line separated products without duplicates', async () => {
    const { mergeProducts } = await import('../src/core/ai/analyzers');
    expect(mergeProducts(['Яйца'], 'яйца, Помидоры;\n  сыр  косичка ,')).toEqual([
      'Яйца',
      'Помидоры',
      'сыр косичка',
    ]);
  });
});
