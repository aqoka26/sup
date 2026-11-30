import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS,
  dayStreak,
  evaluateAchievements,
  intensityFactor,
  loadLevel,
  muscleLoad,
  targetWeightReached,
  weekStart,
  weeklyStreak,
  type AchievementStats,
  type MuscleSet,
} from '../src';

describe('карта мышечной нагрузки', () => {
  const base = {
    exerciseId: 'bench',
    primaryMuscleId: 'chest',
    secondaryMuscleIds: ['triceps', 'front_delts'],
    setType: 'working',
    completed: true,
    rpe: null,
  } as const;
  const sets: MuscleSet[] = [
    { ...base, localDate: '2026-03-10' },
    { ...base, localDate: '2026-03-10', rpe: 9.5 },
    { ...base, localDate: '2026-03-10', rpe: 6 },
    { ...base, localDate: '2026-03-10', setType: 'warmup' },
    { ...base, localDate: '2026-03-10', completed: false },
    { ...base, localDate: '2026-03-01' },
    {
      ...base,
      exerciseId: 'dips',
      localDate: '2026-03-09',
      secondaryMuscleIds: ['triceps', 'triceps', 'chest'],
    },
  ];

  it('поправка на RPE', () => {
    expect(intensityFactor(null)).toBe(1);
    expect(intensityFactor(5)).toBe(0.75);
    expect(intensityFactor(8)).toBe(1);
    expect(intensityFactor(10)).toBe(1.1);
  });

  it('за день считает только завершённые рабочие подходы', () => {
    const m = muscleLoad(sets, 'day', '2026-03-10');
    const chest = m.get('chest')!;
    expect(chest.primarySets).toBe(3);
    expect(chest.effectiveSets).toBe(2.85);
    expect(chest.level).toBe('moderate');
    expect(m.get('triceps')!.secondarySets).toBe(3);
    expect(m.get('triceps')!.effectiveSets).toBe(1.43);
    expect(m.has('back')).toBe(false);
  });

  it('за неделю учитывает вчерашние упражнения и не дублирует мышцы', () => {
    const m = muscleLoad(sets, 'week', '2026-03-10');
    const chest = m.get('chest')!;
    expect(chest.primarySets).toBe(4);
    expect(chest.secondarySets).toBe(0);
    expect(chest.exerciseIds).toEqual(['bench', 'dips']);
    expect(m.get('triceps')!.secondarySets).toBe(4);
  });

  it('месяц включает ранние подходы', () => {
    expect(muscleLoad(sets, 'month', '2026-03-10').get('chest')!.primarySets).toBe(5);
  });

  it('пороги уровней', () => {
    expect(loadLevel(0, 'week')).toBe('none');
    expect(loadLevel(9, 'week')).toBe('moderate');
    expect(loadLevel(10, 'week')).toBe('high');
    expect(loadLevel(21, 'week')).toBe('veryHigh');
    expect(loadLevel(5, 'day')).toBe('high');
    // 60 подходов за 30 дней ≈ 14 в неделю.
    expect(loadLevel(60, 'month')).toBe('high');
  });
});

describe('серии', () => {
  it('дневная серия не обнуляется, пока сегодня нет записи', () => {
    const d = ['2026-03-07', '2026-03-08', '2026-03-09', '2026-03-01', '2026-03-02'];
    expect(dayStreak(d, '2026-03-10')).toEqual({ current: 3, best: 3 });
    expect(dayStreak(d, '2026-03-11')).toEqual({ current: 0, best: 3 });
    expect(dayStreak([...d, '2026-03-10'], '2026-03-10').current).toBe(4);
  });

  it('понедельник недели', () => {
    expect(weekStart('2026-03-10')).toBe('2026-03-09');
    expect(weekStart('2026-03-15')).toBe('2026-03-09');
    expect(weekStart('2026-03-09')).toBe('2026-03-09');
  });

  it('недельная серия без наказания за текущую неделю', () => {
    const dates = [
      '2026-02-23',
      '2026-02-25',
      '2026-02-27',
      '2026-03-02',
      '2026-03-04',
      '2026-03-06',
      '2026-03-09',
    ];
    expect(weeklyStreak(dates, 3, '2026-03-10')).toEqual({ current: 2, best: 2 });
    const done = [...dates, '2026-03-10', '2026-03-11'];
    expect(weeklyStreak(done, 3, '2026-03-11')).toEqual({ current: 3, best: 3 });
    expect(weeklyStreak(dates, 3, '2026-03-17').current).toBe(0);
  });
});

describe('достижения', () => {
  const empty: AchievementStats = {
    completedWorkouts: 0,
    bestWeeklyStreak: 0,
    completedProgramDays: 0,
    personalRecords: 0,
    foodLoggedDays: 0,
    bestWaterStreak: 0,
    recoveryDays: 0,
    measurements: 0,
    masteredExercises: 0,
    targetWeightReached: false,
  };

  it('уникальные id и ничего не открыто с нуля', () => {
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
    expect(evaluateAchievements(empty).every((a) => !a.unlocked)).toBe(true);
  });

  it('открывает по порогу', () => {
    const r = evaluateAchievements({ ...empty, completedWorkouts: 10, targetWeightReached: true });
    const open = r.filter((a) => a.unlocked).map((a) => a.def.id);
    expect(open).toEqual(['first_workout', 'workouts_10', 'target_weight']);
  });

  it('желаемый вес в обе стороны', () => {
    expect(targetWeightReached(90, 79.9, 80)).toBe(true);
    expect(targetWeightReached(90, 81, 80)).toBe(false);
    expect(targetWeightReached(60, 65, 65)).toBe(true);
    expect(targetWeightReached(null, 65, 65)).toBe(false);
    expect(targetWeightReached(65, 65, 65)).toBe(false);
  });
});
