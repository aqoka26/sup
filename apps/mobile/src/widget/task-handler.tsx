import { toLocalDate } from '@volt/calculations';
import type { WidgetTaskHandlerProps } from 'react-native-android-widget';
import { loadSnapshot } from './snapshot-store';
import { TODAY_WIDGET, TodayWidget } from './TodayWidget';

/**
 * Фоновая отрисовка виджета (добавление, периодическое обновление Android, изменение размера).
 * Данные берутся из последнего снимка приложения: Android не даёт надёжно выполнять
 * синхронизацию в фоне по расписанию, поэтому значения обновляются, когда открыто приложение.
 */
export async function widgetTaskHandler(props: WidgetTaskHandlerProps): Promise<void> {
  if (props.widgetInfo.widgetName !== TODAY_WIDGET) return;
  switch (props.widgetAction) {
    case 'WIDGET_ADDED':
    case 'WIDGET_UPDATE':
    case 'WIDGET_RESIZED': {
      const snapshot = loadSnapshot();
      const tz = snapshot?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
      props.renderWidget(<TodayWidget snapshot={snapshot} today={toLocalDate(new Date(), tz)} />);
      break;
    }
    default:
      break;
  }
  return Promise.resolve();
}
