import {
  isoWeekday,
  isWithinQuietHours,
  timeZoneOffsetMinutes,
  toLocalDate,
  type IsoWeekday,
} from '@volt/calculations';
import type { Env } from '../env';

/**
 * Push через Expo Push Service (бесплатно, поверх FCM). Ключ FCM хранится в проекте Expo,
 * у сервера секретов нет. Тексты нейтральные: без веса, калорий и других данных о здоровье.
 */
export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
export const EXPO_TOKEN_RE = /^Expo(nent)?PushToken\[[A-Za-z0-9_-]{10,200}\]$/;

export interface WeeklySchedule {
  weekday: IsoWeekday;
  time: string;
}

/** Локальное время HH:MM в часовом поясе. */
export function localTime(nowMs: number, timeZone: string): string {
  const local = new Date(nowMs + timeZoneOffsetMinutes(nowMs, timeZone) * 60000);
  return local.toISOString().slice(11, 16);
}

/**
 * Пора ли отправлять недельный отчёт: наступил нужный день и час (крон — раз в час),
 * за последние 6 дней отчёт не отправлялся, и сейчас не тихие часы.
 */
export function weeklyReportDue(
  nowMs: number,
  timeZone: string,
  schedule: WeeklySchedule,
  lastSentIso: string | null,
  quiet: { start: string; end: string } | null,
): boolean {
  const today = toLocalDate(nowMs, timeZone);
  if (isoWeekday(today) !== schedule.weekday) return false;
  const now = localTime(nowMs, timeZone);
  if (now.slice(0, 2) !== schedule.time.slice(0, 2)) return false;
  if (quiet && isWithinQuietHours(now, quiet.start, quiet.end)) return false;
  return lastSentIso === null || nowMs - Date.parse(lastSentIso) > 6 * 86_400_000;
}

interface DueRow {
  token_id: string;
  token: string;
  timezone: string | null;
  last_weekly_report_at: string | null;
  schedule_json: string | null;
  quiet_start: string | null;
  quiet_end: string | null;
}

type Fetch = (input: string, init: RequestInit) => Promise<Response>;

/** Отправляет недельные отчёты, которым пришло время. Возвращает число отправленных. */
export async function sendWeeklyReports(
  env: Env,
  nowMs: number,
  fetchFn: Fetch = (i, init) => fetch(i, init),
): Promise<number> {
  const { results } = await env.DB.prepare(
    `SELECT t.id AS token_id, t.token, t.timezone, t.last_weekly_report_at,
            p.schedule_json, p.quiet_start, p.quiet_end
     FROM push_tokens t
     JOIN notification_preferences p ON p.user_id = t.user_id AND p.category = 'weekly_report'
     WHERE t.revoked_at IS NULL AND p.enabled = 1 AND t.timezone IS NOT NULL`,
  ).all<DueRow>();
  const due = results.filter((r) => {
    let s: WeeklySchedule;
    try {
      s = JSON.parse(r.schedule_json ?? '') as WeeklySchedule;
    } catch {
      return false;
    }
    const quiet = r.quiet_start && r.quiet_end ? { start: r.quiet_start, end: r.quiet_end } : null;
    return weeklyReportDue(nowMs, r.timezone!, s, r.last_weekly_report_at, quiet);
  });
  if (!due.length) return 0;
  const nowIso = new Date(nowMs).toISOString();
  let sent = 0;
  for (let i = 0; i < due.length; i += 100) {
    const chunk = due.slice(i, i + 100);
    const res = await fetchFn(EXPO_PUSH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(
        chunk.map((r) => ({
          to: r.token,
          title: 'Итоги недели',
          body: 'Посмотри, как прошла неделя',
          channelId: 'weekly_report',
          data: { category: 'weekly_report' },
        })),
      ),
    });
    if (!res.ok) continue;
    const body = (await res.json().catch(() => null)) as {
      data?: { status: string; details?: { error?: string } }[];
    } | null;
    const tickets = body?.data ?? [];
    const stmts: D1PreparedStatement[] = [];
    chunk.forEach((r, idx) => {
      const t = tickets[idx];
      if (t?.status === 'ok') {
        sent += 1;
        stmts.push(
          env.DB.prepare('UPDATE push_tokens SET last_weekly_report_at = ? WHERE id = ?').bind(
            nowIso,
            r.token_id,
          ),
        );
      } else if (t?.details?.error === 'DeviceNotRegistered') {
        stmts.push(
          env.DB.prepare('UPDATE push_tokens SET revoked_at = ? WHERE id = ?').bind(
            nowIso,
            r.token_id,
          ),
        );
      }
    });
    if (stmts.length) await env.DB.batch(stmts);
  }
  return sent;
}
