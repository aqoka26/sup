import { addDays } from '@volt/calculations';
import { plannedEventDataSchema, type PlannedEventData } from '@volt/validation';
import type { ActionContext } from '../data/actions';
import type { SqlExecutor } from '../db/types';
import { rowToData } from '../sync/entities';

export type PlannedEvent = PlannedEventData & { id: string };
export type PlannedEventInput = Omit<PlannedEventData, 'completedAt'> & {
  /** Повторять еженедельно N раз (включая первое событие). */
  repeatWeeks?: number;
};

interface Row extends Record<string, unknown> {
  id: string;
}

const toEvent = (r: Row): PlannedEvent => ({
  ...(rowToData('planned_events', r) as PlannedEventData),
  id: r.id,
});

export async function listEvents(
  db: SqlExecutor,
  from: string,
  to: string,
): Promise<PlannedEvent[]> {
  const rows = await db.all<Row>(
    `SELECT * FROM planned_events WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?
     ORDER BY local_date, coalesce(local_time, ''), title`,
    [from, to],
  );
  return rows.map(toEvent);
}

export async function getEvent(db: SqlExecutor, id: string): Promise<PlannedEvent | null> {
  const r = await db.first<Row>(
    'SELECT * FROM planned_events WHERE id = ? AND deleted_at IS NULL',
    [id],
  );
  return r ? toEvent(r) : null;
}

/** Создаёт событие (или серию еженедельных событий). Возвращает id созданных записей. */
export async function addEvent(ctx: ActionContext, input: PlannedEventInput): Promise<string[]> {
  const { repeatWeeks = 1, ...rest } = input;
  const weeks = Math.min(26, Math.max(1, Math.floor(repeatWeeks)));
  const base = plannedEventDataSchema.parse({ ...rest, completedAt: null });
  const ids: string[] = [];
  await ctx.store.write(async (w) => {
    for (let i = 0; i < weeks; i++) {
      const id = ctx.newId();
      await w.save('planned_events', id, { ...base, localDate: addDays(base.localDate, i * 7) });
      ids.push(id);
    }
  });
  return ids;
}

export async function updateEvent(
  ctx: ActionContext,
  id: string,
  patch: Partial<Omit<PlannedEventData, 'completedAt'>>,
): Promise<void> {
  const current = await getEvent(ctx.store.db, id);
  if (!current) throw new Error('Событие не найдено');
  const { id: _id, ...data } = current;
  const next = plannedEventDataSchema.parse({ ...data, ...patch });
  await ctx.store.save('planned_events', id, next);
}

export async function setEventDone(ctx: ActionContext, id: string, done: boolean): Promise<void> {
  await ctx.store.patch('planned_events', id, {
    completedAt: done ? ctx.now().toISOString() : null,
  });
}

export async function deleteEvent(ctx: ActionContext, id: string): Promise<void> {
  await ctx.store.remove('planned_events', id);
}

/** Что было записано в каждый день: для календаря активности. */
export interface DayActivity {
  date: string;
  workout: boolean;
  food: boolean;
  water: boolean;
  measurement: boolean;
  recovery: boolean;
  events: number;
  eventsDone: number;
}

export async function loadActivity(
  db: SqlExecutor,
  from: string,
  to: string,
): Promise<Map<string, DayActivity>> {
  const out = new Map<string, DayActivity>();
  const day = (d: string) => {
    let a = out.get(d);
    if (!a) {
      a = {
        date: d,
        workout: false,
        food: false,
        water: false,
        measurement: false,
        recovery: false,
        events: 0,
        eventsDone: 0,
      };
      out.set(d, a);
    }
    return a;
  };
  const range = [from, to];
  const dates = async (sql: string) => (await db.all<{ d: string }>(sql, range)).map((r) => r.d);
  for (const d of await dates(
    `SELECT DISTINCT local_date AS d FROM workout_sessions
     WHERE deleted_at IS NULL AND status = 'completed' AND local_date BETWEEN ? AND ?`,
  ))
    day(d).workout = true;
  for (const d of await dates(
    `SELECT DISTINCT local_date AS d FROM food_entries WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
  ))
    day(d).food = true;
  for (const d of await dates(
    `SELECT DISTINCT local_date AS d FROM water_entries WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
  ))
    day(d).water = true;
  for (const d of await dates(
    `SELECT DISTINCT local_date AS d FROM body_measurements WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
  ))
    day(d).measurement = true;
  for (const d of await dates(
    `SELECT DISTINCT local_date AS d FROM recovery_entries WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ?`,
  ))
    day(d).recovery = true;
  const ev = await db.all<{ d: string; n: number; done: number }>(
    `SELECT local_date AS d, count(*) AS n, count(completed_at) AS done FROM planned_events
     WHERE deleted_at IS NULL AND local_date BETWEEN ? AND ? GROUP BY local_date`,
    range,
  );
  for (const r of ev) {
    day(r.d).events = r.n;
    day(r.d).eventsDone = r.done;
  }
  return out;
}

/** Сетка месяца (понедельник — первый столбец): даты или null для пустых ячеек. */
export function monthGrid(month: string): (string | null)[][] {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const first = `${month}-01`;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dow = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const lead = (dow + 6) % 7;
  const cells: (string | null)[] = [
    ...Array<null>(lead).fill(null),
    ...Array.from({ length: days }, (_, i) => addDays(first, i)),
  ];
  while (cells.length % 7) cells.push(null);
  const rows: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
  return rows;
}
