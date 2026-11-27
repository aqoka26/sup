/**
 * Работа со временем: таймер отдыха по отметке окончания и локальные даты
 * в часовом поясе пользователя.
 */

export interface RestTimerState {
  /** UTC-отметка окончания отдыха, мс. Источник истины для таймера. */
  endsAtMs: number | null;
  /** Остаток, сохранённый при паузе, мс. */
  pausedRemainingMs: number | null;
  durationMs: number;
}

export function startRestTimer(durationSec: number, nowMs: number): RestTimerState {
  if (!Number.isFinite(durationSec) || durationSec <= 0)
    throw new RangeError('durationSec must be > 0');
  const durationMs = Math.round(durationSec * 1000);
  return { endsAtMs: nowMs + durationMs, pausedRemainingMs: null, durationMs };
}

/**
 * Остаток считается от отметки окончания, поэтому корректен после сворачивания
 * приложения, перезапуска процесса и «засыпания» JS-таймеров.
 */
export function restTimerRemainingMs(state: RestTimerState, nowMs: number): number {
  if (state.pausedRemainingMs != null) return state.pausedRemainingMs;
  if (state.endsAtMs == null) return 0;
  return Math.max(0, state.endsAtMs - nowMs);
}

export function pauseRestTimer(state: RestTimerState, nowMs: number): RestTimerState {
  if (state.pausedRemainingMs != null) return state;
  return { ...state, endsAtMs: null, pausedRemainingMs: restTimerRemainingMs(state, nowMs) };
}

export function resumeRestTimer(state: RestTimerState, nowMs: number): RestTimerState {
  if (state.pausedRemainingMs == null) return state;
  return { ...state, endsAtMs: nowMs + state.pausedRemainingMs, pausedRemainingMs: null };
}

export function adjustRestTimer(
  state: RestTimerState,
  deltaSec: number,
  nowMs: number,
): RestTimerState {
  const deltaMs = Math.round(deltaSec * 1000);
  if (state.pausedRemainingMs != null) {
    return { ...state, pausedRemainingMs: Math.max(0, state.pausedRemainingMs + deltaMs) };
  }
  if (state.endsAtMs == null) return state;
  return { ...state, endsAtMs: Math.max(nowMs, state.endsAtMs + deltaMs) };
}

/** Продолжительность тренировки по отметкам начала/окончания с учётом пауз. */
export function elapsedMs(startedAtMs: number, nowMs: number, pausedTotalMs = 0): number {
  return Math.max(0, nowMs - startedAtMs - pausedTotalMs);
}

/** Форматирует мс как M:SS или H:MM:SS. */
export function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** Проверяет, что строка — валидный IANA-часовой пояс. */
export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Локальная дата (YYYY-MM-DD) момента `instant` в часовом поясе `timeZone`.
 * Используется для привязки записей дневника к «дню пользователя».
 */
export function toLocalDate(instant: Date | number | string, timeZone: string): string {
  const d = instant instanceof Date ? instant : new Date(instant);
  if (Number.isNaN(d.getTime())) throw new RangeError('Invalid date');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Смещение часового пояса относительно UTC в минутах для момента `instant`. */
export function timeZoneOffsetMinutes(instant: Date | number, timeZone: string): number {
  const d = instant instanceof Date ? instant : new Date(instant);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

/**
 * Границы локального дня в UTC: [startUtcMs, endUtcMs). Корректно для дней
 * перехода на летнее/зимнее время (23 или 25 часов).
 */
export function localDayBoundsUtc(
  localDate: string,
  timeZone: string,
): { startMs: number; endMs: number } {
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number];
  const startOf = (yy: number, mm: number, dd: number): number => {
    const guess = Date.UTC(yy, mm - 1, dd);
    // Две итерации достаточно для сходимости около переходов DST.
    let ts = guess - timeZoneOffsetMinutes(guess, timeZone) * 60000;
    ts = guess - timeZoneOffsetMinutes(ts, timeZone) * 60000;
    return ts;
  };
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  return {
    startMs: startOf(y, m, d),
    endMs: startOf(next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate()),
  };
}

/** Прибавляет дни к локальной дате YYYY-MM-DD. */
export function addDays(localDate: string, days: number): string {
  const [y, m, d] = localDate.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

/** Попадает ли локальное время HH:MM в тихие часы (интервал может переходить через полночь). */
export function isWithinQuietHours(localTime: string, start: string, end: string): boolean {
  const toMin = (t: string) => {
    const [h, mm] = t.split(':').map(Number) as [number, number];
    return h * 60 + mm;
  };
  const t = toMin(localTime);
  const s = toMin(start);
  const e = toMin(end);
  if (s === e) return false;
  return s < e ? t >= s && t < e : t >= s || t < e;
}
