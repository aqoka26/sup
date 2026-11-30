import { toLocalDate } from '@volt/calculations';
import type { ApiClient } from '../api/client';
import type { SqlExecutor } from '../db/types';
import { getSetting, setSetting } from '../training/workout';
import { recordNewAchievements } from './achievements';
import {
  getReminderSettings,
  PUSH_REGISTRATION_KEY,
  rescheduleReminders,
  type NotificationScheduler,
} from './reminders';

export interface EngagementDeps {
  db: SqlExecutor;
  api: ApiClient;
  timeZone: string;
  now: Date;
  /** null — уведомления не разрешены: напоминания не планируются. */
  scheduler: NotificationScheduler | null;
  /** Push-токен устройства или null, если push не настроен в сборке. */
  pushToken: () => Promise<string | null>;
}

const localTimeOf = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(d);

/**
 * После синхронизации и при открытии приложения: новые достижения, пересчёт локальных
 * напоминаний и (если доступен) регистрация push для недельного отчёта.
 * Каждая часть независима: сбой одной не мешает остальным.
 */
export async function refreshEngagement(
  deps: EngagementDeps,
): Promise<{ newAchievements: string[] }> {
  const { db, timeZone, now } = deps;
  const today = toLocalDate(now, timeZone);
  let newAchievements: string[] = [];
  try {
    newAchievements = await recordNewAchievements(
      db,
      today,
      now,
      localTimeOf(now, timeZone),
      deps.scheduler,
    );
  } catch {
    // Достижения пересчитаются в следующий раз.
  }
  if (deps.scheduler) {
    try {
      await registerPush(deps);
    } catch {
      // Без сети или push — останутся локальные уведомления.
    }
    try {
      await rescheduleReminders(db, deps.scheduler, now.getTime(), timeZone, today);
    } catch {
      // План пересчитается при следующем открытии.
    }
  }
  return { newAchievements };
}

async function registerPush(deps: EngagementDeps): Promise<void> {
  const { db, api, timeZone } = deps;
  const token = await deps.pushToken();
  const prev = await getSetting(db, PUSH_REGISTRATION_KEY);
  if (!token) {
    if (prev) await setSetting(db, PUSH_REGISTRATION_KEY, null);
    return;
  }
  const s = await getReminderSettings(db);
  const body = {
    token,
    platform: 'android' as const,
    timezone: timeZone,
    enabled: s.enabled,
    quietHours: s.quietHours,
    weeklyReport: s.weeklyReport,
  };
  const fingerprint = JSON.stringify(body);
  if (prev === fingerprint) return;
  await api.request('PUT', '/notifications/push-token', { body });
  await setSetting(db, PUSH_REGISTRATION_KEY, fingerprint);
}
