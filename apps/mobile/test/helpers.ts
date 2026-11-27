import { randomUUID } from 'node:crypto';
import { migrateLocalDatabase } from '../src/core/db/migrate';
import { LocalStore } from '../src/core/sync/store';
import { openNodeDatabase } from './node-db';

export class TestClock {
  constructor(public ms = Date.parse('2026-11-27T09:00:00.000Z')) {}
  now = (): Date => new Date(this.ms);
  advance(ms: number): void {
    this.ms += ms;
  }
}

export async function setupStore() {
  const db = openNodeDatabase();
  await migrateLocalDatabase(db);
  const clock = new TestClock();
  const store = new LocalStore({ db, newId: randomUUID, now: clock.now });
  return { db, clock, store };
}

export const PROFILE_ID = '0f0e0d0c-0b0a-4908-8706-050403020100';

export function serverProfileData(overrides: Record<string, unknown> = {}) {
  return {
    displayName: '',
    birthDate: null,
    bmrSex: null,
    heightCm: null,
    currentWeightKg: null,
    targetWeightKg: null,
    activityLevel: null,
    experienceLevel: null,
    trainingLocation: null,
    trainingDaysPerWeek: null,
    sessionDurationMin: null,
    equipment: [],
    foodPreferences: [],
    allergies: [],
    dietaryRestrictions: [],
    injuries: [],
    sleepTargetHours: null,
    unitSystem: 'metric',
    locale: 'ru',
    timezone: 'UTC',
    onboardingCompletedAt: null,
    ...overrides,
  };
}
