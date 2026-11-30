import type { ReminderCategory } from '@volt/calculations';
import { describe, expect, it } from 'vitest';
import type { ApiClient } from '../src/core/api/client';
import {
  countPersonalRecords,
  loadAchievements,
  recordNewAchievements,
} from '../src/core/engagement/achievements';
import {
  addEvent,
  deleteEvent,
  listEvents,
  loadActivity,
  monthGrid,
  setEventDone,
  updateEvent,
} from '../src/core/engagement/planner';
import { refreshEngagement } from '../src/core/engagement/refresh';
import {
  getReminderSettings,
  getTrainingWeekdays,
  REST_TIMER_ID,
  rescheduleReminders,
  saveReminderSettings,
  scheduleRestEnd,
  setTrainingWeekdays,
  type NotificationScheduler,
} from '../src/core/engagement/reminders';
import { buildWidgetSnapshot } from '../src/core/engagement/widget';
import { loadMuscleMap } from '../src/core/progress/muscles';
import { saveCatalog } from '../src/core/training/catalog';
import { catalogExercise, seedWorkout, setup } from './fixtures';

describe('карта мышечной нагрузки на устройстве', () => {
  it('берёт мышцы из каталога и пропускает упражнения без данных', async () => {
    const { db, ctx } = await setup();
    await saveCatalog(db, {
      version: 'v1',
      muscleGroups: [],
      equipment: [],
      programs: [],
      exercises: [
        catalogExercise({
          id: 'bench',
          nameRu: 'Жим лёжа',
          secondaryMuscleIds: ['triceps', 'shoulders'],
        }),
      ],
    });
    await seedWorkout(
      ctx,
      '2026-11-25',
      [
        [80, 8],
        [80, 8, 9],
      ],
      'bench',
    );
    await seedWorkout(ctx, '2026-11-10', [[70, 10]], 'bench');
    await seedWorkout(ctx, '2026-11-25', [[50, 10]], 'unknown_exercise');

    const week = await loadMuscleMap(db, 'week', '2026-11-27');
    expect(week.get('chest')).toMatchObject({
      primarySets: 2,
      effectiveSets: 2.1,
      level: 'moderate',
      exerciseIds: ['bench'],
    });
    expect(week.get('triceps')).toMatchObject({ secondarySets: 2, effectiveSets: 1.05 });
    expect([...week.keys()].sort()).toEqual(['chest', 'shoulders', 'triceps']);

    expect((await loadMuscleMap(db, 'month', '2026-11-27')).get('chest')!.primarySets).toBe(3);
    expect((await loadMuscleMap(db, 'day', '2026-11-27')).size).toBe(0);
  });
});

describe('календарь', () => {
  it('создаёт серию событий, отмечает выполнение и показывает активность дня', async () => {
    const { db, ctx } = await setup();
    const ids = await addEvent(ctx, {
      kind: 'meal',
      title: '  Обед  ',
      localDate: '2026-11-27',
      localTime: '13:00',
      durationMin: null,
      remindBeforeMin: 15,
      programDayId: null,
      notes: null,
      repeatWeeks: 3,
    });
    expect(ids).toHaveLength(3);
    const events = await listEvents(db, '2026-11-01', '2026-12-31');
    expect(events.map((e) => e.localDate)).toEqual(['2026-11-27', '2026-12-04', '2026-12-11']);
    expect(events[0]!.title).toBe('Обед');
    await setEventDone(ctx, ids[0]!, true);
    await updateEvent(ctx, ids[1]!, { localTime: '14:00' });
    await expect(updateEvent(ctx, ids[1]!, { localTime: '25:00' })).rejects.toThrow();
    await deleteEvent(ctx, ids[2]!);
    const after = await listEvents(db, '2026-11-01', '2026-12-31');
    expect(after).toHaveLength(2);
    expect(after[0]!.completedAt).not.toBeNull();
    expect(after[1]!.localTime).toBe('14:00');

    await seedWorkout(ctx, '2026-11-27', [[60, 10]]);
    const act = await loadActivity(db, '2026-11-01', '2026-11-30');
    expect(act.get('2026-11-27')).toMatchObject({
      workout: true,
      food: false,
      events: 1,
      eventsDone: 1,
    });
    // Изменения попадают в очередь синхронизации.
    const out = await db.first<{ n: number }>(
      "SELECT count(*) AS n FROM outbox WHERE entity = 'planned_events'",
    );
    expect(out!.n).toBeGreaterThan(0);
  });

  it('сетка месяца начинается с понедельника', () => {
    const g = monthGrid('2026-12');
    expect(g[0]).toEqual([
      null,
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05',
      '2026-12-06',
    ]);
    expect(g.at(-1)!.filter(Boolean).at(-1)).toBe('2026-12-31');
    expect(g.every((w) => w.length === 7)).toBe(true);
  });
});

class FakeScheduler implements NotificationScheduler {
  scheduled = new Map<string, { category: string; title: string; atMs: number }>();
  presented: { category: string; title: string }[] = [];
  listScheduledIds() {
    return Promise.resolve([...this.scheduled.keys()]);
  }
  scheduleAt(id: string, category: ReminderCategory, title: string, _body: string, atMs: number) {
    this.scheduled.set(id, { category, title, atMs });
    return Promise.resolve();
  }
  cancel(id: string) {
    this.scheduled.delete(id);
    return Promise.resolve();
  }
  presentNow(category: ReminderCategory, title: string) {
    this.presented.push({ category, title });
    return Promise.resolve();
  }
}

describe('напоминания на устройстве', () => {
  it('планирует по настройкам, пересчитывает без дублей и не трогает таймер отдыха', async () => {
    const { db } = await setup();
    const sch = new FakeScheduler();
    await setTrainingWeekdays(db, [1, 3, 5]);
    const now = Date.parse('2026-11-30T05:00:00Z'); // пн 08:00 по Москве
    const plan = await rescheduleReminders(db, sch, now, 'Europe/Moscow', '2026-11-30');
    expect(plan.filter((n) => n.category === 'workout').map((n) => n.localDate)).toEqual([
      '2026-11-30',
      '2026-12-02',
      '2026-12-04',
    ]);
    expect(sch.scheduled.size).toBe(plan.length);
    await scheduleRestEnd(db, sch, now + 90_000);
    expect(sch.scheduled.get(REST_TIMER_ID)?.category).toBe('rest_timer');

    // Отключили тренировки — их напоминания сняты, таймер отдыха остался.
    const s = await getReminderSettings(db);
    await saveReminderSettings(db, { ...s, enabled: { ...s.enabled, workout: false } });
    await rescheduleReminders(db, sch, now, 'Europe/Moscow', '2026-11-30');
    const cats = [...sch.scheduled.values()].map((v) => v.category);
    expect(cats).not.toContain('workout');
    expect(cats).toContain('rest_timer');
    await scheduleRestEnd(db, sch, null);
    expect(sch.scheduled.has(REST_TIMER_ID)).toBe(false);
  });

  it('по умолчанию дни тренировок берутся из профиля', async () => {
    const { db } = await setup();
    await db.run('UPDATE profile SET training_days_per_week = 4');
    expect(await getTrainingWeekdays(db)).toEqual([1, 2, 4, 5]);
  });

  it('push-регистрация отключает локальный недельный отчёт и не повторяется без изменений', async () => {
    const { db } = await setup();
    const sch = new FakeScheduler();
    const calls: unknown[] = [];
    const api = {
      request: (_m: string, _p: string, opts: { body: unknown }) => {
        calls.push(opts.body);
        return Promise.resolve({ registered: true });
      },
    } as unknown as ApiClient;
    const deps = {
      db,
      api,
      timeZone: 'Europe/Moscow',
      now: new Date('2026-11-30T05:00:00Z'),
      scheduler: sch,
      pushToken: () => Promise.resolve('ExponentPushToken[abcdefghijklmnop]'),
    };
    await refreshEngagement(deps);
    await refreshEngagement(deps);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ timezone: 'Europe/Moscow', weeklyReport: { weekday: 7 } });
    expect([...sch.scheduled.values()].some((v) => v.category === 'weekly_report')).toBe(false);
    // Без push — локальный отчёт возвращается.
    await refreshEngagement({ ...deps, pushToken: () => Promise.resolve(null) });
    expect([...sch.scheduled.values()].some((v) => v.category === 'weekly_report')).toBe(true);
  });
});

describe('достижения на устройстве', () => {
  it('открывает первую тренировку, уведомляет один раз и считает рекорды', async () => {
    const { db, ctx } = await setup();
    const sch = new FakeScheduler();
    const at = new Date('2026-11-27T12:00:00Z');
    expect(await recordNewAchievements(db, '2026-11-27', at, '15:00', sch)).toEqual([]);
    await seedWorkout(ctx, '2026-11-20', [[80, 8]]);
    expect(await recordNewAchievements(db, '2026-11-27', at, '15:00', sch)).toEqual([
      'first_workout',
    ]);
    expect(sch.presented).toEqual([
      { category: 'achievements', title: 'Достижение: Первая тренировка' },
    ]);
    expect(await recordNewAchievements(db, '2026-11-27', at, '15:00', sch)).toEqual([]);

    await seedWorkout(ctx, '2026-11-24', [[85, 8]]);
    // В тихие часы — без уведомления, но достижение отмечено.
    expect(await recordNewAchievements(db, '2026-11-27', at, '23:30', sch)).toEqual(['first_pr']);
    expect(sch.presented).toHaveLength(1);
    const view = await loadAchievements(db, '2026-11-27');
    expect(view.stats).toMatchObject({ completedWorkouts: 2, personalRecords: 1 });
    expect(view.items.find((a) => a.def.id === 'first_pr')?.unlockedAt).not.toBeNull();
  });

  it('рекорд — только улучшение прошлого результата', () => {
    const base = {
      exerciseId: 'b',
      setType: 'working',
      loadType: 'external',
      completed: true,
    } as const;
    expect(
      countPersonalRecords([
        { ...base, localDate: '2026-11-01', weightKg: 80, reps: 5 },
        { ...base, localDate: '2026-11-08', weightKg: 75, reps: 5 },
        { ...base, localDate: '2026-11-15', weightKg: 82.5, reps: 5 },
        { ...base, localDate: '2026-11-22', weightKg: 85, reps: 5 },
      ]),
    ).toBe(2);
  });
});

describe('снимок для виджета', () => {
  it('калории, БЖУ, вода и следующая тренировка из календаря', async () => {
    const { db, ctx } = await setup();
    const now = new Date('2026-11-30T09:00:00Z');
    const empty = await buildWidgetSnapshot(db, '2026-11-30', now, 'Europe/Moscow');
    expect(empty).toMatchObject({
      date: '2026-11-30',
      timeZone: 'Europe/Moscow',
      calories: { eaten: 0, target: null },
      water: { ml: 0, target: null },
      nextWorkout: null,
    });
    await addEvent(ctx, {
      kind: 'workout',
      title: 'Ноги',
      localDate: '2026-12-02',
      localTime: '19:00',
      durationMin: null,
      remindBeforeMin: null,
      programDayId: null,
      notes: null,
    });
    await db.run(
      `INSERT INTO water_entries (id, local_date, amount_ml, consumed_at, version, sync_status, updated_at)
       VALUES ('w1', '2026-11-30', 250, '2026-11-30T08:00:00.000Z', 0, 'pending', '2026-11-30T08:00:00.000Z')`,
    );
    const s = await buildWidgetSnapshot(db, '2026-11-30', now, 'Europe/Moscow');
    expect(s.water.ml).toBe(250);
    expect(s.nextWorkout).toEqual({ title: 'Ноги', date: '2026-12-02', time: '19:00' });
  });
});
