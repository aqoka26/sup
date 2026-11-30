import type { SyncChange, SyncEntity } from '@volt/types';

/**
 * Правила синхронизации (общие для клиента и сервера).
 *
 * Сервер хранит монотонную версию каждой записи. Клиент отправляет изменение с
 * baseVersion — версией, на которой основана правка.
 *  - baseVersion === serverVersion → изменение применяется, версия +1.
 *  - baseVersion < serverVersion  → конфликт. Для «журнальных» сущностей (только
 *    добавление: вода, подходы, замеры) конфликт решается автоматически по полям;
 *    для критичных (профиль, цели) — сохраняются обе версии для ручного выбора.
 */

export type ConflictPolicy = 'manual' | 'field_merge' | 'last_writer_wins';

export const CONFLICT_POLICIES: Record<SyncEntity, ConflictPolicy> = {
  profiles: 'manual',
  user_goals: 'manual',
  workout_sessions: 'field_merge',
  workout_session_exercises: 'last_writer_wins',
  workout_sets: 'last_writer_wins',
  food_entries: 'last_writer_wins',
  user_products: 'last_writer_wins',
  water_entries: 'last_writer_wins',
  body_measurements: 'field_merge',
  recovery_entries: 'last_writer_wins',
  supplement_entries: 'last_writer_wins',
  planned_events: 'last_writer_wins',
};

export type ConflictResolution =
  | { kind: 'apply'; data: Record<string, unknown> | null; deleted: boolean }
  | { kind: 'keep_server' }
  | { kind: 'manual' };

export interface ServerRecordState {
  version: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  updatedAt: string;
  /** Значения полей на baseVersion клиента, если сервер их знает (для трёхстороннего слияния). */
  baseData?: Record<string, unknown> | null;
}

/**
 * Разрешает конфликт для изменения, основанного на устаревшей версии.
 * Удаление (tombstone) на сервере имеет приоритет над устаревшей правкой,
 * кроме политики manual, где пользователь решает сам.
 */
export function resolveConflict(
  change: Pick<SyncChange, 'entity' | 'op' | 'data' | 'clientUpdatedAt'>,
  server: ServerRecordState,
): ConflictResolution {
  const policy = CONFLICT_POLICIES[change.entity];
  if (policy === 'manual') return { kind: 'manual' };
  if (server.deleted && change.op === 'upsert') return { kind: 'keep_server' };
  if (change.op === 'delete') return { kind: 'apply', data: null, deleted: true };

  if (policy === 'last_writer_wins') {
    return change.clientUpdatedAt > server.updatedAt
      ? { kind: 'apply', data: change.data, deleted: false }
      : { kind: 'keep_server' };
  }
  // field_merge: трёхстороннее слияние. Поле, изменённое только одной стороной,
  // берётся от неё; поле, изменённое обеими по-разному, — конфликт.
  const base = server.baseData;
  const serverData = server.data ?? {};
  const clientData = change.data ?? {};
  if (!base) return { kind: 'manual' };
  const merged: Record<string, unknown> = { ...serverData };
  const keys = new Set([...Object.keys(serverData), ...Object.keys(clientData)]);
  for (const k of keys) {
    const b = JSON.stringify(base[k]);
    const s = JSON.stringify(serverData[k]);
    const c = JSON.stringify(clientData[k]);
    const clientChanged = c !== b && k in clientData;
    const serverChanged = s !== b;
    if (clientChanged && serverChanged && c !== s) return { kind: 'manual' };
    if (clientChanged) merged[k] = clientData[k];
  }
  return { kind: 'apply', data: merged, deleted: false };
}

/**
 * Сжимает очередь outbox: несколько изменений одной записи объединяются в одно
 * (последнее), сохраняя baseVersion самого раннего. Изменения дедуплицируются по changeId.
 */
export function compactOutbox<T extends SyncChange>(changes: readonly T[]): T[] {
  const seen = new Set<string>();
  const byEntity = new Map<string, T>();
  const order: string[] = [];
  for (const c of changes) {
    if (seen.has(c.changeId)) continue;
    seen.add(c.changeId);
    const key = `${c.entity}:${c.entityId}`;
    const prev = byEntity.get(key);
    if (!prev) {
      byEntity.set(key, c);
      order.push(key);
    } else {
      byEntity.set(key, { ...c, baseVersion: prev.baseVersion });
    }
  }
  return order.map((k) => byEntity.get(k)!);
}

/**
 * Экспоненциальная задержка с полным джиттером (AWS «full jitter»).
 * `random` передаётся для детерминированных тестов.
 */
export function backoffDelayMs(
  attempt: number,
  baseMs = 1000,
  capMs = 5 * 60_000,
  random: () => number = Math.random,
): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.floor(random() * exp);
}

/**
 * Ключ дедупликации для импорта из Health Connect и файлов: источник + тип + момент + значение.
 */
export function dedupeKey(parts: {
  source: string;
  type: string;
  at: string;
  value: number | string;
}): string {
  return `${parts.source}|${parts.type}|${parts.at}|${parts.value}`;
}

export function dedupeBy<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    const k = key(item);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(item);
  }
  return out;
}
