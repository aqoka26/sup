import { describe, expect, it } from 'vitest';
import {
  aggregateByDay,
  comparePeriods,
  estimateReadiness,
  exerciseRecords,
  measurementSeries,
  periodRange,
  previousPeriodRange,
  sleepDurationMinutes,
  summarizeSeries,
  trainedExercises,
  type StrengthSet,
} from '../src';

describe('периоды', () => {
  it('неделя включает сегодня и 6 предыдущих дней', () => {
    expect(periodRange('week', '2026-03-10')).toEqual({ from: '2026-03-04', to: '2026-03-10' });
    expect(previousPeriodRange('week', '2026-03-10')).toEqual({
      from: '2026-02-25',
      to: '2026-03-03',
    });
  });
  it('«всё время» не ограничено и не сравнивается', () => {
    expect(periodRange('all', '2026-03-10').from).toBeNull();
    expect(previousPeriodRange('all', '2026-03-10')).toBeNull();
  });
});

describe('агрегация по дням', () => {
  it('суммирует за день и не добавляет пустые дни', () => {
    const r = aggregateByDay(
      [
        { date: '2026-01-02', value: 300 },
        { date: '2026-01-01', value: 500 },
        { date: '2026-01-02', value: 200 },
      ],
      'sum',
    );
    expect(r).toEqual([
      { date: '2026-01-01', value: 500 },
      { date: '2026-01-02', value: 500 },
    ]);
  });
  it('last берёт последнее значение дня, max — наибольшее', () => {
    const pts = [
      { date: '2026-01-01', value: 80 },
      { date: '2026-01-01', value: 79.5 },
    ];
    expect(aggregateByDay(pts, 'last')[0]!.value).toBe(79.5);
    expect(aggregateByDay(pts, 'max')[0]!.value).toBe(80);
  });
});

describe('сравнение периодов', () => {
  const days = [
    { date: '2026-03-01', value: 2000 },
    { date: '2026-03-02', value: 2200 },
    { date: '2026-03-08', value: 2400 },
    { date: '2026-03-10', value: 2600 },
  ];
  it('среднее только по дням с данными', () => {
    const c = comparePeriods(days, 'week', '2026-03-10', 'mean')!;
    expect(c.current).toBe(2500);
    expect(c.previous).toBe(2100);
    expect(c.delta).toBe(400);
    expect(c.deltaPercent).toBe(19);
    expect(c.currentDays).toBe(2);
  });
  it('нет данных в прошлом периоде — дельта неизвестна, а не ноль', () => {
    const c = comparePeriods([{ date: '2026-03-10', value: 1 }], 'week', '2026-03-10', 'sum')!;
    expect(c.previous).toBeNull();
    expect(c.delta).toBeNull();
  });
});

describe('замеры', () => {
  const ms = [
    {
      localDate: '2026-01-01',
      measuredAt: '2026-01-01T08:00:00Z',
      values: [
        { metric: 'weight', side: 'none' as const, value: 176.4, unit: 'lb' as const },
        { metric: 'biceps', side: 'left' as const, value: 36, unit: 'cm' as const },
      ],
    },
    {
      localDate: '2026-01-01',
      measuredAt: '2026-01-01T20:00:00Z',
      values: [{ metric: 'weight', side: 'none' as const, value: 80.4, unit: 'kg' as const }],
    },
    {
      localDate: '2026-01-05',
      measuredAt: '2026-01-05T08:00:00Z',
      values: [{ metric: 'biceps', side: 'left' as const, value: 14.5, unit: 'in' as const }],
    },
  ];
  it('переводит в базовые единицы и берёт последний замер дня', () => {
    expect(measurementSeries(ms, 'weight')).toEqual([{ date: '2026-01-01', value: 80.4 }]);
    expect(measurementSeries(ms, 'biceps', 'left')).toEqual([
      { date: '2026-01-01', value: 36 },
      { date: '2026-01-05', value: 36.83 },
    ]);
    expect(measurementSeries(ms, 'biceps', 'right')).toEqual([]);
  });
  it('сводка ряда', () => {
    const s = summarizeSeries(measurementSeries(ms, 'biceps', 'left'));
    expect(s.change).toBe(0.83);
    expect(summarizeSeries([]).mean).toBeNull();
  });
});

describe('силовые рекорды', () => {
  const base = {
    exerciseId: 'bench',
    setType: 'working',
    loadType: 'external',
    completed: true,
  } as const;
  const sets: StrengthSet[] = [
    { ...base, localDate: '2026-01-01', weightKg: 80, reps: 8 },
    { ...base, localDate: '2026-01-08', weightKg: 100, reps: 1 },
    { ...base, localDate: '2026-01-08', weightKg: 60, reps: 20 },
    { ...base, localDate: '2026-01-08', weightKg: 120, reps: 3, completed: false },
    { ...base, localDate: '2026-01-08', weightKg: 40, reps: 10, setType: 'warmup' },
    {
      exerciseId: 'pullup',
      localDate: '2026-01-02',
      setType: 'working',
      loadType: 'bodyweight',
      weightKg: null,
      reps: 12,
      completed: true,
    },
  ];
  it('разделяет фактический 1ПМ и оценку', () => {
    const r = exerciseRecords('bench', sets);
    expect(r.actual1Rm).toEqual({ weightKg: 100, date: '2026-01-08' });
    expect(r.estimated1Rm).toEqual({ value: 101.3, weightKg: 80, reps: 8, date: '2026-01-01' });
    expect(r.heaviest?.weightKg).toBe(100);
    expect(r.mostReps?.reps).toBe(20);
    // 20 повторений не экстраполируются; незавершённые и разминочные подходы не считаются.
    expect(r.e1rmByDay).toEqual([
      { date: '2026-01-01', value: 101.3 },
      { date: '2026-01-08', value: 100 },
    ]);
    expect(r.workingSets).toBe(3);
  });
  it('для собственного веса считается только рекорд повторений', () => {
    const r = exerciseRecords('pullup', sets);
    expect(r.mostReps?.reps).toBe(12);
    expect(r.estimated1Rm).toBeNull();
    expect(r.heaviest).toBeNull();
    expect(trainedExercises(sets)).toEqual(['bench', 'pullup']);
  });
});

describe('восстановление', () => {
  it('сон через полночь', () => {
    expect(sleepDurationMinutes('23:30', '07:15')).toBe(465);
    expect(sleepDurationMinutes('25:00', '07:00')).toBeNull();
  });
  it('оценка готовности по известным данным', () => {
    expect(
      estimateReadiness({ sleepMinutes: 480, sleepQuality: 4, fatigue: 2, stress: 2, soreness: 3 }),
    ).toBe(3.8);
    expect(
      estimateReadiness({
        sleepMinutes: 300,
        sleepQuality: null,
        fatigue: null,
        stress: null,
        soreness: null,
      }),
    ).toBe(2.5);
    expect(
      estimateReadiness({
        sleepMinutes: null,
        sleepQuality: null,
        fatigue: null,
        stress: null,
        soreness: null,
      }),
    ).toBeNull();
  });
});
