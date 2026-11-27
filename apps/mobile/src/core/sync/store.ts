import type { SyncEntity } from '@volt/types';
import { parseSyncData } from '@volt/validation';
import type { SqlDatabase, SqlExecutor } from '../db/types';
import { dataToColumns, LOCAL_ENTITIES, rowToData } from './entities';

/** local — изменение пользователя (нужна отправка), sync — данные пришли или обновились при синхронизации. */
export type ChangeSource = 'local' | 'sync';
export type Listener = (source: ChangeSource) => void;

/** Уведомляет экраны об изменении локальных данных (запись пользователя или синхронизация). */
export class ChangeBus {
  private readonly listeners = new Set<Listener>();
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  emit(source: ChangeSource): void {
    for (const l of this.listeners) l(source);
  }
}

export class InvalidLocalDataError extends Error {
  constructor(
    readonly entity: SyncEntity,
    readonly issues: readonly { path: readonly PropertyKey[]; message: string }[],
  ) {
    super(`INVALID_${entity.toUpperCase()}_DATA`);
    this.name = 'InvalidLocalDataError';
  }
}

export interface StoreDeps {
  db: SqlDatabase;
  newId: () => string;
  now?: () => Date;
  bus?: ChangeBus;
}

/** Запись в рамках одной транзакции: строка таблицы и строка outbox меняются вместе. */
export interface LocalWriter {
  save(entity: SyncEntity, id: string, data: Record<string, unknown>): Promise<void>;
  /** Частичное изменение существующей записи: недостающие поля берутся из текущей строки. */
  patch(entity: SyncEntity, id: string, patch: Record<string, unknown>): Promise<void>;
  remove(entity: SyncEntity, id: string): Promise<void>;
  readonly tx: SqlExecutor;
}

interface VersionRow {
  version: number;
}

export class LocalStore {
  readonly db: SqlDatabase;
  readonly bus: ChangeBus;
  private readonly newId: () => string;
  private readonly now: () => Date;

  constructor(deps: StoreDeps) {
    this.db = deps.db;
    this.newId = deps.newId;
    this.now = deps.now ?? (() => new Date());
    this.bus = deps.bus ?? new ChangeBus();
  }

  /** Выполняет несколько изменений атомарно и уведомляет подписчиков после фиксации. */
  async write<T>(fn: (w: LocalWriter) => Promise<T>): Promise<T> {
    const result = await this.db.transaction((tx) => fn(this.writer(tx)));
    this.bus.emit('local');
    return result;
  }

  save(entity: SyncEntity, id: string, data: Record<string, unknown>): Promise<void> {
    return this.write((w) => w.save(entity, id, data));
  }

  patch(entity: SyncEntity, id: string, patch: Record<string, unknown>): Promise<void> {
    return this.write((w) => w.patch(entity, id, patch));
  }

  remove(entity: SyncEntity, id: string): Promise<void> {
    return this.write((w) => w.remove(entity, id));
  }

  private writer(tx: SqlExecutor): LocalWriter {
    const save = async (entity: SyncEntity, id: string, data: Record<string, unknown>) => {
      const parsed = parseSyncData(entity, data);
      if (!parsed.success) throw new InvalidLocalDataError(entity, parsed.error.issues);
      const clean = parsed.data as Record<string, unknown>;
      const table = LOCAL_ENTITIES[entity].table;
      const nowIso = this.now().toISOString();
      const cols = dataToColumns(entity, clean);
      const existing = await tx.first<VersionRow>(`SELECT version FROM ${table} WHERE id = ?`, [
        id,
      ]);
      await tx.run(
        `INSERT INTO ${table} (id, ${cols.map((c) => c.column).join(', ')}, version, sync_status, updated_at, deleted_at)
         VALUES (?, ${cols.map(() => '?').join(', ')}, 0, 'pending', ?, NULL)
         ON CONFLICT (id) DO UPDATE SET ${cols.map((c) => `${c.column} = excluded.${c.column}`).join(', ')},
           sync_status = 'pending', updated_at = excluded.updated_at, deleted_at = NULL`,
        [id, ...cols.map((c) => c.value), nowIso],
      );
      await this.enqueue(tx, entity, id, 'upsert', existing?.version ?? 0, clean, nowIso);
    };

    const patch = async (entity: SyncEntity, id: string, changes: Record<string, unknown>) => {
      const table = LOCAL_ENTITIES[entity].table;
      const row = await tx.first<Record<string, unknown>>(
        `SELECT * FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
        [id],
      );
      if (!row) throw new Error(`NOT_FOUND:${entity}:${id}`);
      await save(entity, id, { ...rowToData(entity, row), ...changes });
    };

    const remove = async (entity: SyncEntity, id: string) => {
      const table = LOCAL_ENTITIES[entity].table;
      const nowIso = this.now().toISOString();
      const row = await tx.first<VersionRow>(
        `SELECT version FROM ${table} WHERE id = ? AND deleted_at IS NULL`,
        [id],
      );
      if (!row) return;
      await tx.run(
        `UPDATE ${table} SET deleted_at = ?, updated_at = ?, sync_status = 'pending' WHERE id = ?`,
        [nowIso, nowIso, id],
      );
      await this.enqueue(tx, entity, id, 'delete', row.version, null, nowIso);
    };

    return { save, patch, remove, tx };
  }

  private async enqueue(
    tx: SqlExecutor,
    entity: SyncEntity,
    id: string,
    op: 'upsert' | 'delete',
    version: number,
    data: Record<string, unknown> | null,
    nowIso: string,
  ): Promise<void> {
    // Новое изменение заменяет отклонённые сервером: они уже не будут отправлены.
    await tx.run(`DELETE FROM outbox WHERE entity = ? AND entity_id = ? AND status = 'failed'`, [
      entity,
      id,
    ]);
    // Базовая версия — та, что уже ждёт отправки (если есть), иначе версия строки.
    const queued = await tx.first<{ base_version: number }>(
      `SELECT base_version FROM outbox WHERE entity = ? AND entity_id = ? ORDER BY created_at, rowid LIMIT 1`,
      [entity, id],
    );
    await tx.run(
      `INSERT INTO outbox (change_id, entity, entity_id, op, base_version, data_json, client_updated_at, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [
        this.newId(),
        entity,
        id,
        op,
        queued?.base_version ?? version,
        data ? JSON.stringify(data) : null,
        nowIso,
        nowIso,
      ],
    );
  }
}
