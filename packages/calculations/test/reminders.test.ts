import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REMINDER_SETTINGS,
  isoWeekday,
  normalizeReminderSettings,
  planReminders,
  zonedTimeToUtcMs,
  type ReminderContext,
  type ReminderSettings,
} from '../src';

const TZ = 'Europe/Moscow';
const ctx: ReminderContext = {
  workoutWeekdays: [1, 3, 5],
  workoutDoneDates: [],
  waterGoalReachedToday: false,
  events: [],
};
const allOn: ReminderSettings = {
  ...DEFAULT_REMINDER_SETTINGS,
  enabled: { ...DEFAULT_REMINDER_SETTINGS.enabled, water: true, meals: true },
  maxPerDay: 20,
};
// 2026-03-09 — понедельник, 07:00 по Москве.
const now = Date.parse('2026-03-09T04:00:00Z');

describe('время и часовые пояса', () => {
  it('локальное время → UTC, в том числе в день перехода на летнее время', () => {
    expect(new Date(zonedTimeToUtcMs('2026-03-09', '18:00', TZ)).toISOString()).toBe(
      '2026-03-09T15:00:00.000Z',
    );
    expect(new Date(zonedTimeToUtcMs('2026-03-29', '09:00', 'Europe/Berlin')).toISOString()).toBe(
      '2026-03-29T07:00:00.000Z',
    );
    expect(new Date(zonedTimeToUtcMs('2026-03-28', '09:00', 'Europe/Berlin')).toISOString()).toBe(
      '2026-03-28T08:00:00.000Z',
    );
  });
  it('день недели ISO', () => {
    expect(isoWeekday('2026-03-09')).toBe(1);
    expect(isoWeekday('2026-03-15')).toBe(7);
  });
});

describe('план напоминаний', () => {
  it('тренировки по дням программы, замер и отчёт раз в неделю', () => {
    const r = planReminders(DEFAULT_REMINDER_SETTINGS, ctx, now, TZ, '2026-03-09');
    expect(r.filter((n) => n.category === 'workout').map((n) => n.localDate)).toEqual([
      '2026-03-09',
      '2026-03-11',
      '2026-03-13',
    ]);
    expect(r.find((n) => n.category === 'measurements')!.localDate).toBe('2026-03-09');
    expect(r.find((n) => n.category === 'weekly_report')!.localDate).toBe('2026-03-15');
    expect(r.some((n) => n.category === 'water')).toBe(false);
    expect(r.map((n) => n.fireAtMs)).toEqual([...r.map((n) => n.fireAtMs)].sort((a, b) => a - b));
  });

  it('не напоминает о тренировке, если она уже сделана, и о воде, если цель выполнена', () => {
    const r = planReminders(
      allOn,
      { ...ctx, workoutDoneDates: ['2026-03-09'], waterGoalReachedToday: true },
      now,
      TZ,
      '2026-03-09',
    );
    expect(r.some((n) => n.key === 'workout:2026-03-09')).toBe(false);
    expect(r.some((n) => n.category === 'water' && n.localDate === '2026-03-09')).toBe(false);
    expect(r.filter((n) => n.category === 'water' && n.localDate === '2026-03-10')).toHaveLength(6);
  });

  it('тихие часы, прошедшее время и лимит в день', () => {
    const s: ReminderSettings = {
      ...allOn,
      water: { from: '06:00', to: '23:00', intervalMinutes: 60 },
      maxPerDay: 4,
    };
    const later = Date.parse('2026-03-09T09:30:00Z'); // 12:30 по Москве
    const r = planReminders(s, ctx, later, TZ, '2026-03-09', 2);
    const today = r.filter((n) => n.localDate === '2026-03-09');
    expect(today).toHaveLength(4);
    expect(today.some((n) => n.category === 'workout')).toBe(true);
    expect(today.some((n) => n.category === 'measurements')).toBe(false); // 08:30 уже прошло
    const tomorrow = r.filter((n) => n.localDate === '2026-03-10');
    expect(tomorrow.every((n) => n.localTime >= '08:00' && n.localTime < '22:00')).toBe(true);
  });

  it('события календаря: напоминание заранее, нейтральный текст по умолчанию', () => {
    const events: ReminderContext['events'] = [
      {
        id: 'a',
        kind: 'meal',
        title: 'Обед с овсянкой',
        localDate: '2026-03-09',
        localTime: '13:00',
        remindBeforeMin: null,
        done: false,
      },
      {
        id: 'b',
        kind: 'workout',
        title: 'Ноги',
        localDate: '2026-03-10',
        localTime: '00:10',
        remindBeforeMin: 30,
        done: false,
      },
      {
        id: 'c',
        kind: 'custom',
        title: 'Врач',
        localDate: '2026-03-09',
        localTime: '15:00',
        remindBeforeMin: 60,
        done: false,
      },
      {
        id: 'd',
        kind: 'custom',
        title: 'Без напоминания',
        localDate: '2026-03-09',
        localTime: '16:00',
        remindBeforeMin: null,
        done: false,
      },
      {
        id: 'e',
        kind: 'custom',
        title: 'Сделано',
        localDate: '2026-03-09',
        localTime: '17:00',
        remindBeforeMin: 10,
        done: true,
      },
    ];
    const s: ReminderSettings = { ...allOn, quietHours: null };
    const r = planReminders(s, { ...ctx, events }, now, TZ, '2026-03-09');
    const meal = r.find((n) => n.key === 'event:a')!;
    expect(meal).toMatchObject({
      category: 'meals',
      localTime: '12:45',
      title: 'Запланированный приём пищи',
    });
    // Переход через полночь назад.
    expect(r.find((n) => n.key === 'event:b')).toMatchObject({
      localDate: '2026-03-09',
      localTime: '23:40',
    });
    // Запланированная тренировка заменяет напоминание по программе в этот день.
    expect(r.some((n) => n.key === 'workout:2026-03-10')).toBe(false);
    expect(r.find((n) => n.key === 'event:c')!.title).toBe('Напоминание');
    expect(r.some((n) => n.key === 'event:d' || n.key === 'event:e')).toBe(false);
    const shown = planReminders(
      { ...s, showEventTitles: true },
      { ...ctx, events },
      now,
      TZ,
      '2026-03-09',
    );
    expect(shown.find((n) => n.key === 'event:c')!.title).toBe('Врач');
  });

  it('отключённая категория не планируется', () => {
    const s = { ...allOn, enabled: { ...allOn.enabled, workout: false } };
    expect(planReminders(s, ctx, now, TZ, '2026-03-09').some((n) => n.category === 'workout')).toBe(
      false,
    );
  });
});

describe('настройки', () => {
  it('битые значения заменяются значениями по умолчанию', () => {
    const s = normalizeReminderSettings({
      enabled: { water: true, workout: 'yes' },
      quietHours: { start: '25:00', end: '07:00' },
      water: { intervalMinutes: 7 },
      maxPerDay: 0,
    });
    expect(s.enabled.water).toBe(true);
    expect(s.enabled.workout).toBe(true);
    expect(s.quietHours).toEqual({ start: '22:00', end: '07:00' });
    expect(s.water.intervalMinutes).toBe(120);
    expect(s.maxPerDay).toBe(6);
    expect(normalizeReminderSettings({ quietHours: null }).quietHours).toBeNull();
    expect(normalizeReminderSettings('x')).toEqual(DEFAULT_REMINDER_SETTINGS);
  });

  it('тексты зависят от ситуации: остаток воды, программа, уже записанная еда', () => {
    const r = planReminders(
      allOn,
      {
        ...ctx,
        waterTodayMl: 800,
        waterGoalMl: 2000,
        mealsLoggedToday: ['breakfast'],
        nextWorkoutName: 'День ног',
      },
      now,
      TZ,
      '2026-03-09',
    );
    const water = r.filter((n) => n.category === 'water');
    expect(water.find((n) => n.localDate === '2026-03-09')!.body).toContain('1,2 л');
    expect(water.find((n) => n.localDate === '2026-03-10')!.body).toBe('Не забудь попить воды');
    expect(r.find((n) => n.key === 'workout:2026-03-09')!.body).toBe('По программе: День ног');
    const meals = r.filter((n) => n.category === 'meals' && n.localDate === '2026-03-09');
    expect(meals.map((n) => n.key)).toEqual(['meal:2026-03-09:lunch', 'meal:2026-03-09:dinner']);
    expect(r.some((n) => n.key === 'meal:2026-03-10:breakfast')).toBe(true);
  });

  it('время приёмов пищи читается из настроек, битое заменяется значением по умолчанию', () => {
    const s = normalizeReminderSettings({ mealTimes: { breakfast: '07:15', lunch: 'xx' } });
    expect(s.mealTimes).toEqual({ breakfast: '07:15', lunch: '13:30', dinner: '19:30' });
  });
});
