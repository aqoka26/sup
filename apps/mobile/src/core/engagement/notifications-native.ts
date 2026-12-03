import type { ReminderCategory } from '@volt/calculations';
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { NotificationScheduler } from './reminders';

/**
 * Локальные уведомления через expo-notifications. Каждая категория — отдельный канал Android,
 * поэтому пользователь может отключить её и в настройках системы.
 */
const CHANNELS: Record<ReminderCategory, string> = {
  workout: 'Тренировки',
  water: 'Вода',
  measurements: 'Замеры',
  rest_timer: 'Окончание отдыха',
  meals: 'Питание по плану',
  weekly_report: 'Итоги недели',
  custom: 'Мои напоминания',
  achievements: 'Достижения',
};

let configured = false;

export async function configureNotifications(): Promise<void> {
  if (configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: () =>
      Promise.resolve({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
  });
  if (Platform.OS === 'android') {
    for (const [id, name] of Object.entries(CHANNELS)) {
      await Notifications.setNotificationChannelAsync(id, {
        name,
        importance:
          id === 'rest_timer'
            ? Notifications.AndroidImportance.HIGH
            : Notifications.AndroidImportance.DEFAULT,
        // На экране блокировки текст скрыт: показывается только название приложения.
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      });
    }
  }
}

export type NotificationPermission = 'granted' | 'denied' | 'undetermined';

export async function notificationPermission(): Promise<NotificationPermission> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

export async function requestNotificationPermission(): Promise<NotificationPermission> {
  await configureNotifications();
  const p = await Notifications.requestPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

export const nativeScheduler: NotificationScheduler = {
  async listScheduledIds() {
    return (await Notifications.getAllScheduledNotificationsAsync()).map((r) => r.identifier);
  },
  async scheduleAt(id, category, title, body, atMs) {
    await configureNotifications();
    await Notifications.scheduleNotificationAsync({
      identifier: id,
      content: { title, body, data: { category } },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: atMs,
        channelId: category,
      },
    });
  },
  async cancel(id) {
    await Notifications.cancelScheduledNotificationAsync(id);
  },
  async presentNow(category, title, body) {
    await configureNotifications();
    await Notifications.scheduleNotificationAsync({
      content: { title, body, data: { category } },
      trigger: Platform.OS === 'android' ? { channelId: category } : null,
    });
  },
};

/**
 * Токен для push (Expo Push Service поверх FCM). Требует projectId EAS и ключа FCM в проекте
 * Expo; без них возвращает null — тогда работают только локальные уведомления.
 */
export async function expoPushToken(): Promise<string | null> {
  const extra = Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined;
  const projectId = extra?.eas?.projectId;
  if (!projectId || Platform.OS !== 'android') return null;
  try {
    return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch {
    return null;
  }
}

/** Постоянное уведомление идущей тренировки: обновляется после каждого подхода и отдыха. */
export const WORKOUT_LIVE_ID = 'workout-live';
const WORKOUT_LIVE_CHANNEL = 'workout_live';
let liveChannelReady = false;

export async function showWorkoutLive(
  title: string,
  body: string,
  workoutId: string,
): Promise<void> {
  if ((await notificationPermission()) !== 'granted') return;
  await configureNotifications();
  if (Platform.OS === 'android' && !liveChannelReady) {
    // Низкая важность: обновления без звука и всплывающих баннеров.
    await Notifications.setNotificationChannelAsync(WORKOUT_LIVE_CHANNEL, {
      name: 'Идущая тренировка',
      importance: Notifications.AndroidImportance.LOW,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      showBadge: false,
    });
    liveChannelReady = true;
  }
  await Notifications.scheduleNotificationAsync({
    identifier: WORKOUT_LIVE_ID,
    content: {
      title,
      body,
      sticky: true,
      autoDismiss: false,
      data: { url: `/workout/${workoutId}` },
    },
    trigger: Platform.OS === 'android' ? { channelId: WORKOUT_LIVE_CHANNEL } : null,
  });
}

export async function hideWorkoutLive(): Promise<void> {
  await Notifications.dismissNotificationAsync(WORKOUT_LIVE_ID).catch(() => undefined);
}
