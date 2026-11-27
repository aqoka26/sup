import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { addWater, logWeight, undoLastWater, type ActionContext } from '../src/core/data/actions';
import {
  completeOnboarding,
  planFromAnswers,
  validateBody,
  type OnboardingAnswers,
} from '../src/core/data/onboarding';
import {
  getActiveGoal,
  getProfile,
  latestWeightKg,
  listMeasurements,
  listWaterForDay,
} from '../src/core/data/queries';
import { SyncEngine } from '../src/core/sync/engine';
import { FakeSyncServer } from './fake-server';
import { PROFILE_ID, serverProfileData, setupStore } from './helpers';

const answers: OnboardingAnswers = {
  displayName: ' Максим ',
  birthDate: '1995-05-20',
  sex: 'male',
  heightCm: 180,
  weightKg: 82,
  targetWeightKg: 78,
  activity: 'moderate',
  experience: 'intermediate',
  goal: 'fat_loss',
  location: 'gym',
  equipment: ['штанга', 'гантели'],
  daysPerWeek: 4,
  sessionDurationMin: 60,
  foodPreferences: [],
  allergies: ['арахис'],
  dietaryRestrictions: [],
  injuries: [],
  sleepTargetHours: 8,
  unitSystem: 'metric',
  deficitContraindicated: false,
};

async function setup() {
  const s = await setupStore();
  const server = new FakeSyncServer();
  server.seed('profiles', PROFILE_ID, serverProfileData());
  const engine = new SyncEngine({
    db: s.db,
    transport: server,
    newId: randomUUID,
    now: s.clock.now,
  });
  await engine.pull();
  const ctx: ActionContext = {
    store: s.store,
    newId: randomUUID,
    now: s.clock.now,
    timeZone: 'Europe/Moscow',
  };
  return { ...s, server, engine, ctx };
}

describe('onboarding', () => {
  it('validates body parameters and age', () => {
    const today = '2026-11-27';
    expect(validateBody(answers, today)).toEqual([]);
    expect(validateBody({ ...answers, displayName: ' ', birthDate: '2015-01-01' }, today)).toEqual([
      'NAME_REQUIRED',
      'TOO_YOUNG',
    ]);
    expect(
      validateBody({ ...answers, birthDate: '1995-13-45', heightCm: 90, weightKg: 400 }, today),
    ).toEqual(['BIRTH_DATE_INVALID', 'HEIGHT_OUT_OF_RANGE', 'WEIGHT_OUT_OF_RANGE']);
  });

  it('does not apply a deficit to minors', () => {
    const plan = planFromAnswers({ ...answers, birthDate: '2010-01-01' }, '2026-11-27');
    expect(plan.notes).toContain('minor_no_deficit_or_surplus');
    // Без дефицита и профицита: калории равны TDEE с точностью до округления.
    expect(Math.abs(plan.targets.calories - plan.tdee)).toBeLessThanOrEqual(25);
  });

  it('saves profile, goal and first weigh-in, and they sync to the server', async () => {
    const { ctx, db, engine, server } = await setup();
    const plan = planFromAnswers(answers, '2026-11-27');
    const { goalId } = await completeOnboarding(ctx, PROFILE_ID, answers, plan.targets, plan);

    const profile = await getProfile(db);
    expect(profile).toMatchObject({
      displayName: 'Максим',
      bmrSex: 'male',
      currentWeightKg: 82,
      equipment: ['штанга', 'гантели'],
      allergies: ['арахис'],
      timezone: 'Europe/Moscow',
      onboardingCompletedAt: '2026-11-27T09:00:00.000Z',
    });
    const goal = await getActiveGoal(db);
    expect(goal).toMatchObject({
      id: goalId,
      ...plan.targets,
      manualCalories: false,
      isActive: true,
    });
    expect(latestWeightKg(await listMeasurements(db))).toBe(82);

    expect(await engine.push()).toMatchObject({ sent: 3, applied: 3 });
    expect(server.rows.get(PROFILE_ID)?.data).toMatchObject({ displayName: 'Максим' });
    expect(server.rows.get(goalId)?.data).toMatchObject({ calories: plan.targets.calories });
  });

  it('marks edited targets as manual and deactivates the previous goal', async () => {
    const { ctx, db } = await setup();
    const plan = planFromAnswers(answers, '2026-11-27');
    const first = await completeOnboarding(ctx, PROFILE_ID, answers, plan.targets, plan);
    const second = await completeOnboarding(
      ctx,
      PROFILE_ID,
      answers,
      { ...plan.targets, calories: plan.targets.calories - 100 },
      plan,
    );
    expect(await getActiveGoal(db)).toMatchObject({ id: second.goalId, manualCalories: true });
    expect(await db.first('SELECT is_active FROM user_goals WHERE id = ?', [first.goalId])).toEqual(
      {
        is_active: 0,
      },
    );
  });
});

describe('daily actions', () => {
  it('adds water for the local day and undoes the last entry', async () => {
    const { ctx, db, clock } = await setup();
    clock.ms = Date.parse('2026-11-27T21:30:00Z'); // 00:30 следующего дня по Москве
    await addWater(ctx, 250);
    clock.advance(60_000);
    await addWater(ctx, 500);
    expect((await listWaterForDay(db, '2026-11-28')).map((w) => w.amountMl)).toEqual([250, 500]);
    expect(await undoLastWater(ctx)).toBe(true);
    expect((await listWaterForDay(db, '2026-11-28')).map((w) => w.amountMl)).toEqual([250]);
  });

  it('logs weight as a measurement and updates the profile atomically', async () => {
    const { ctx, db } = await setup();
    await logWeight(ctx, 81.46, PROFILE_ID);
    expect(latestWeightKg(await listMeasurements(db))).toBe(81.5);
    expect(await getProfile(db)).toMatchObject({ currentWeightKg: 81.5 });
  });
});
