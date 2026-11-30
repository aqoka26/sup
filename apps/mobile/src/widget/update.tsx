import { Platform } from 'react-native';
import { requestWidgetUpdate } from 'react-native-android-widget';
import type { SqlExecutor } from '../core/db/types';
import { buildWidgetSnapshot } from '../core/engagement/widget';
import { saveSnapshot } from './snapshot-store';
import { TODAY_WIDGET, TodayWidget } from './TodayWidget';

/** Пересчитывает снимок и перерисовывает виджеты на рабочем столе (если они добавлены). */
export async function updateWidgets(
  db: SqlExecutor | null,
  today: string,
  timeZone: string,
): Promise<void> {
  if (Platform.OS !== 'android') return;
  const snapshot = db ? await buildWidgetSnapshot(db, today, new Date(), timeZone) : null;
  saveSnapshot(snapshot);
  await requestWidgetUpdate({
    widgetName: TODAY_WIDGET,
    renderWidget: () => <TodayWidget snapshot={snapshot} today={today} />,
  });
}
