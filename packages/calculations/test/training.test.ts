import { describe, expect, it } from 'vitest';
import type { WorkoutSetInput } from '@volt/types';
import {
  calculatePlates,
  calculateTonnage,
  estimateOneRepMax,
  recommendProgression,
  roundDownToStep,
} from '../src';

const set = (p: Partial<WorkoutSetInput>): WorkoutSetInput => ({
  setType: 'working',
  loadType: 'external',
  weightKg: 100,
  reps: 5,
  completed: true,
  ...p,
});

describe('tonnage', () => {
  it('sums weight × reps for completed working sets only', () => {
    const r = calculateTonnage([
      set({ setType: 'warmup', weightKg: 60, reps: 10 }),
      set({}),
      set({ reps: 4 }),
      set({ completed: false }),
    ]);
    expect(r.externalKg).toBe(900);
    expect(r.workingSets).toBe(2);
    expect(r.reps).toBe(9);
  });
  it('doubles reps for unilateral sets', () => {
    expect(calculateTonnage([set({ weightKg: 20, reps: 10, unilateral: true })]).externalKg).toBe(
      400,
    );
  });
  it('handles bodyweight, weighted and assisted sets separately', () => {
    const sets = [
      set({ loadType: 'bodyweight', weightKg: null, reps: 10 }),
      set({ loadType: 'bodyweight_plus', weightKg: 10, reps: 5 }),
      set({ loadType: 'assisted', weightKg: 30, reps: 8 }),
    ];
    const r = calculateTonnage(sets, { bodyweightKg: 80 });
    expect(r.externalKg).toBe(50);
    expect(r.bodyweightKg).toBe(800 + 400 + 400);
    expect(r.totalKg).toBe(1650);
  });
  it('does not invent bodyweight when unknown', () => {
    const r = calculateTonnage([set({ loadType: 'bodyweight', weightKg: null, reps: 10 })]);
    expect(r.totalKg).toBe(0);
    expect(r.bodyweightSetsWithoutMass).toBe(1);
  });
  it('can include warmups on request', () => {
    expect(
      calculateTonnage([set({ setType: 'warmup', weightKg: 50, reps: 10 })], {
        includeWarmups: true,
      }).externalKg,
    ).toBe(500);
  });
});

describe('e1RM (Epley)', () => {
  it('weight × (1 + reps/30)', () => {
    expect(estimateOneRepMax(100, 10)).toEqual({
      value: 133.3,
      kind: 'estimate',
      lowConfidence: false,
    });
  });
  it('a single rep is the actual weight', () => {
    expect(estimateOneRepMax(140, 1)).toEqual({ value: 140, kind: 'actual', lowConfidence: false });
  });
  it('caps extrapolation for high reps', () => {
    const r = estimateOneRepMax(60, 25)!;
    expect(r.value).toBe(84);
    expect(r.lowConfidence).toBe(true);
  });
  it('rejects invalid inputs', () => {
    expect(estimateOneRepMax(0, 5)).toBeNull();
    expect(estimateOneRepMax(100, 2.5)).toBeNull();
  });
});

describe('plate calculator', () => {
  it('loads 102.5 kg on a 20 kg bar', () => {
    const r = calculatePlates(102.5);
    expect(r.perSide).toEqual([25, 15, 1.25]);
    expect(r.exact).toBe(true);
  });
  it('returns nearest lower weight when exact load is impossible', () => {
    const r = calculatePlates(101);
    expect(r.achievedKg).toBe(100);
    expect(r.remainderKg).toBe(1);
    expect(r.exact).toBe(false);
  });
  it('respects limited inventory', () => {
    const r = calculatePlates(100, 20, {
      plates: [
        { weightKg: 20, pairs: 1 },
        { weightKg: 10, pairs: 2 },
      ],
    });
    expect(r.perSide).toEqual([20, 10, 10]);
  });
  it('bar only', () => {
    expect(calculatePlates(20).perSide).toEqual([]);
    expect(calculatePlates(15).exact).toBe(false);
  });
});

describe('double progression', () => {
  const base = { repRangeMin: 8, repRangeMax: 12, weightStepKg: 2.5 };
  it('increases weight when all sets hit the top with reserve', () => {
    const r = recommendProgression({
      ...base,
      lastSessionSets: [
        { weightKg: 60, reps: 12, rir: 2 },
        { weightKg: 60, reps: 12, rir: 1 },
      ],
    });
    expect(r.action).toBe('increase_weight');
    expect(r.suggestedWeightKg).toBe(62.5);
    expect(r.requiresConfirmation).toBe(true);
  });
  it('adds reps within range', () => {
    const r = recommendProgression({
      ...base,
      lastSessionSets: [
        { weightKg: 60, reps: 10 },
        { weightKg: 60, reps: 9 },
      ],
    });
    expect(r.action).toBe('increase_reps');
    expect(r.suggestedRepsTarget).toBe(10);
  });
  it('blocks increase on poor form or low recovery', () => {
    expect(
      recommendProgression({
        ...base,
        lastSessionSets: [{ weightKg: 60, reps: 12, poorForm: true }],
      }).reason,
    ).toBe('poor_form');
    expect(
      recommendProgression({
        ...base,
        recoveryScore: 2,
        lastSessionSets: [{ weightKg: 60, reps: 12 }],
      }).reason,
    ).toBe('low_recovery');
  });
  it('treats RPE 10 at top of range as no reserve', () => {
    expect(
      recommendProgression({ ...base, lastSessionSets: [{ weightKg: 60, reps: 12, rpe: 10 }] })
        .action,
    ).not.toBe('increase_weight');
  });
  it('decreases weight after repeated failures and suggests deload after three', () => {
    const fail = [{ weightKg: 60, reps: 6 }];
    expect(
      recommendProgression({ ...base, lastSessionSets: fail, consecutiveFailedSessions: 1 }).action,
    ).toBe('keep');
    const dec = recommendProgression({
      ...base,
      lastSessionSets: fail,
      consecutiveFailedSessions: 2,
    });
    expect(dec.action).toBe('decrease_weight');
    expect(dec.suggestedWeightKg).toBe(52.5);
    expect(
      recommendProgression({ ...base, lastSessionSets: fail, consecutiveFailedSessions: 3 }).action,
    ).toBe('consider_deload');
  });
  it('rounds down to available step', () => {
    expect(roundDownToStep(54, 2.5)).toBe(52.5);
    expect(roundDownToStep(55, 2.5)).toBe(55);
  });
});
