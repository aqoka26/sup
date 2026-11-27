import { describe, expect, it } from 'vitest';
import type { CatalogProgram } from '@volt/types';
import { nextProgramDayIndex, recommendPrograms, weightStepFor } from '../src/programs';

const program = (p: Partial<CatalogProgram> & { id: string }): CatalogProgram => ({
  name: p.id,
  description: null,
  splitType: 'custom',
  goalType: null,
  durationWeeks: 8,
  level: 'beginner',
  locations: ['gym'],
  daysPerWeek: 3,
  days: [],
  ...p,
});

const catalog = [
  program({
    id: 'gym_beginner',
    level: 'beginner',
    locations: ['gym'],
    daysPerWeek: 3,
    goalType: 'general_health',
  }),
  program({
    id: 'home_bw',
    level: 'beginner',
    locations: ['home', 'outdoor'],
    daysPerWeek: 3,
    goalType: 'general_health',
  }),
  program({
    id: 'ul4',
    level: 'intermediate',
    locations: ['gym'],
    daysPerWeek: 4,
    goalType: 'muscle_gain',
  }),
  program({
    id: 'ppl6',
    level: 'advanced',
    locations: ['gym'],
    daysPerWeek: 6,
    goalType: 'muscle_gain',
  }),
  program({
    id: 'fat',
    level: 'beginner',
    locations: ['gym', 'home'],
    daysPerWeek: 3,
    goalType: 'fat_loss',
  }),
];

describe('recommendPrograms', () => {
  it('prefers matching place, days, level and goal', () => {
    const r = recommendPrograms(catalog, {
      location: 'gym',
      daysPerWeek: 4,
      experience: 'intermediate',
      goal: 'muscle_gain',
    });
    expect(r[0]!.program.id).toBe('ul4');
    expect(r[0]!.reasons).toEqual(['location_match', 'days_match', 'level_match', 'goal_match']);
  });

  it('never ranks a program above the user level or with more days first for a beginner', () => {
    const r = recommendPrograms(catalog, {
      location: 'gym',
      daysPerWeek: 3,
      experience: 'beginner',
      goal: 'muscle_gain',
    });
    expect(['gym_beginner', 'fat']).toContain(r[0]!.program.id);
    expect(r.at(-1)!.program.id).toBe('ppl6');
  });

  it('home users get home programs first', () => {
    const r = recommendPrograms(catalog, {
      location: 'home',
      daysPerWeek: 3,
      experience: 'beginner',
      goal: 'fat_loss',
    });
    expect(r[0]!.program.id).toBe('fat');
    expect(r.slice(0, 2).map((m) => m.program.id)).toContain('home_bw');
  });

  it('is deterministic without preferences', () => {
    const a = recommendPrograms(catalog, {
      location: null,
      daysPerWeek: null,
      experience: null,
      goal: null,
    });
    const b = recommendPrograms([...catalog].reverse(), {
      location: null,
      daysPerWeek: null,
      experience: null,
      goal: null,
    });
    expect(a.map((m) => m.program.id)).toEqual(b.map((m) => m.program.id));
  });
});

describe('training helpers', () => {
  it('weight step depends on equipment', () => {
    expect(weightStepFor(['barbell', 'bench'], 'external')).toBe(2.5);
    expect(weightStepFor(['dumbbell'], 'external')).toBe(2);
    expect(weightStepFor(['machine'], 'machine')).toBe(5);
  });

  it('cycles program days', () => {
    expect(nextProgramDayIndex(null, 3)).toBe(0);
    expect(nextProgramDayIndex(0, 3)).toBe(1);
    expect(nextProgramDayIndex(2, 3)).toBe(0);
  });
});
