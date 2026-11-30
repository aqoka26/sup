import { File, Paths } from 'expo-file-system';
import type { WidgetSnapshot } from '../core/engagement/widget';

/** Снимок для виджета: файл в приватной папке приложения (виджет читает его в фоне). */
const file = () => new File(Paths.document, 'widget-snapshot.json');

export function loadSnapshot(): WidgetSnapshot | null {
  try {
    const f = file();
    return f.exists ? (JSON.parse(f.textSync()) as WidgetSnapshot) : null;
  } catch {
    return null;
  }
}

export function saveSnapshot(s: WidgetSnapshot | null): void {
  const f = file();
  if (s === null) {
    if (f.exists) f.delete();
    return;
  }
  if (!f.exists) f.create();
  f.write(JSON.stringify(s));
}
