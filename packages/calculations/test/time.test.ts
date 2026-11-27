import { describe, expect, it } from 'vitest';
import {
  addDays,
  adjustRestTimer,
  formatDuration,
  isValidTimeZone,
  isWithinQuietHours,
  localDayBoundsUtc,
  pauseRestTimer,
  restTimerRemainingMs,
  resumeRestTimer,
  startRestTimer,
  toLocalDate,
} from '../src';

describe('rest timer based on end timestamp', () => {
  it('recomputes remaining time after the app was backgrounded', () => {
    const t = startRestTimer(90, 1_000_000);
    expect(restTimerRemainingMs(t, 1_000_000)).toBe(90_000);
    // приложение было свёрнуто 60 с — setInterval не тикал
    expect(restTimerRemainingMs(t, 1_060_000)).toBe(30_000);
    expect(restTimerRemainingMs(t, 2_000_000)).toBe(0);
  });
  it('pauses, resumes and adjusts', () => {
    let t = startRestTimer(60, 0);
    t = pauseRestTimer(t, 20_000);
    expect(restTimerRemainingMs(t, 999_999)).toBe(40_000);
    t = resumeRestTimer(t, 100_000);
    expect(restTimerRemainingMs(t, 110_000)).toBe(30_000);
    t = adjustRestTimer(t, 15, 110_000);
    expect(restTimerRemainingMs(t, 110_000)).toBe(45_000);
    t = adjustRestTimer(t, -100, 110_000);
    expect(restTimerRemainingMs(t, 110_000)).toBe(0);
  });
  it('formats durations', () => {
    expect(formatDuration(90_000)).toBe('1:30');
    expect(formatDuration(3_725_000)).toBe('1:02:05');
    expect(formatDuration(500)).toBe('0:01');
  });
});

describe('time zones', () => {
  it('assigns entries to the user local day', () => {
    const instant = '2026-11-27T22:30:00Z';
    expect(toLocalDate(instant, 'UTC')).toBe('2026-11-27');
    expect(toLocalDate(instant, 'Europe/Moscow')).toBe('2026-11-28');
    expect(toLocalDate(instant, 'America/Los_Angeles')).toBe('2026-11-27');
  });
  it('computes local day bounds including DST transitions', () => {
    const msk = localDayBoundsUtc('2026-11-28', 'Europe/Moscow');
    expect(new Date(msk.startMs).toISOString()).toBe('2026-11-27T21:00:00.000Z');
    expect(msk.endMs - msk.startMs).toBe(24 * 3600_000);
    // В Берлине 29.03.2026 переход на летнее время: день длится 23 часа.
    const ber = localDayBoundsUtc('2026-03-29', 'Europe/Berlin');
    expect(ber.endMs - ber.startMs).toBe(23 * 3600_000);
    expect(new Date(ber.startMs).toISOString()).toBe('2026-03-28T23:00:00.000Z');
  });
  it('validates IANA zones', () => {
    expect(isValidTimeZone('Asia/Tashkent')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
  });
  it('adds days across month boundaries', () => {
    expect(addDays('2026-02-27', 2)).toBe('2026-03-01');
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31');
  });
  it('handles quiet hours that cross midnight', () => {
    expect(isWithinQuietHours('23:30', '22:00', '07:00')).toBe(true);
    expect(isWithinQuietHours('06:59', '22:00', '07:00')).toBe(true);
    expect(isWithinQuietHours('12:00', '22:00', '07:00')).toBe(false);
    expect(isWithinQuietHours('13:00', '12:00', '14:00')).toBe(true);
  });
});
