import { backoffDelayMs, compactOutbox } from '@volt/calculations';
import type {
  SyncChange,
  SyncChangeResult,
  SyncEntity,
  SyncOperation,
  SyncPullRecord,
} from '@volt/types';
import { SYNC_PUSH_MAX_CHANGES } from '@volt/validation';
import type { SqlDatabase, SqlExecutor } from '../db/types';
import { dataToColumns, LOCAL_ENTITIES } from './entities';
import type { ChangeBus } from './store';

export interface SyncTransport {
  push(changes: SyncChange[]): Promise<{ results: SyncChangeResult[] }>;
  pull(
    cursor: number,
    limit: number,
  ): Promise<{ records: SyncPullRecord[]; nextCursor: number; hasMore: boolean }>;
}

interface OutboxRow {
  seq: number;
  change_id: string;
  entity: SyncEntity;
  entity_id: string;
  op: SyncOperation;
  base_version: number;
  data_json: string | null;
  client_updated_at: string;
  attempts: number;
  next_attempt_at: string | null;
}

interface ConflictRow {
  id: string;
  entity: SyncEntity;
  entity_id: string;
  local_data_json: string | null;
  server_data_json: string | null;
  server_version: number;
  created_at: string;
}

export interface SyncConflict {
  id: string;
  entity: SyncEntity;
  entityId: string;
  local: Record<string, unknown> | null;
  server: Record<string, unknown> | null;
  serverVersion: number;
  createdAt: string;
}

export interface PushSummary {
  sent: number;
  applied: number;
  conflicts: number;
  rejected: number;
  retried: number;
}

export interface SyncStatus {
  pending: number;
  failed: number;
  conflicts: number;
  lastSyncAt: string | null;
  lastError: string | null;
}

interface ServerRecord {
  version: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
}

const PULL_PAGE = 200;
const MAX_PULL_PAGES = 50;
const MAX_PUSH_ROUNDS = 20;

export interface SyncEngineDeps {
  db: SqlDatabase;
  transport: SyncTransport;
  newId: () => string;
  bus?: ChangeBus;
  now?: () => Date;
  random?: () => number;
}

/**
 * Outbox-синхронизация: локальные изменения отправляются пакетами (идемпотентно по changeId),
 * затем забираются изменения сервера по курсору. Запуски не пересекаются.
 */
export class SyncEngine {
  private running: Promise<void> | null = null;
  private readonly db: SqlDatabase;
  private readonly transport: SyncTransport;
  private readonly newId: () => string;
  private readonly bus: ChangeBus | undefined;
  private readonly now: () => Date;
  private readonly random: () => number;

  constructor(deps: SyncEngineDeps) {
    this.db = deps.db;
    this.transport = deps.transport;
    this.newId = deps.newId;
    this.bus = deps.bus;
    this.now = deps.now ?? (() => new Date());
    this.random = deps.random ?? Math.random;
  }

  /** push → pull. Повторный вызов во время работы ждёт текущий запуск. */
  sync(): Promise<void> {
    if (this.running) return this.running;
    this.running = (async () => {
      try {
        await this.push();
        await this.pull();
        await this.setState('last_sync_at', this.now().toISOString());
        await this.setState('last_error', '');
      } catch (err) {
        await this.setState('last_error', err instanceof Error ? err.message : String(err));
        throw err;
      } finally {
        this.running = null;
        this.bus?.emit('sync');
      }
    })();
    return this.running;
  }

  async push(): Promise<PushSummary> {
    const summary: PushSummary = { sent: 0, applied: 0, conflicts: 0, rejected: 0, retried: 0 };
    for (let round = 0; round < MAX_PUSH_ROUNDS; round++) {
      const batch = await this.dueBatch();
      if (batch.changes.length === 0) break;
      summary.sent += batch.changes.length;
      let results: SyncChangeResult[];
      try {
        results = (await this.transport.push(batch.changes)).results;
      } catch (err) {
        await this.reschedule(
          batch.changes.flatMap((c) => batch.groups.get(groupKey(c)) ?? []),
          err instanceof Error ? err.message : String(err),
        );
        throw err;
      }
      const byId = new Map(results.map((r) => [r.changeId, r]));
      let progressed = false;
      for (const change of batch.changes) {
        const rows = batch.groups.get(groupKey(change)) ?? [];
        const result = byId.get(change.changeId);
        const outcome = await this.applyResult(change, rows, result);
        summary[outcome]++;
        if (outcome !== 'retried') progressed = true;
      }
      if (!progressed) break;
    }
    return summary;
  }

  async pull(): Promise<number> {
    let applied = 0;
    let cursor = Number((await this.getState('pull_cursor')) ?? '0') || 0;
    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const res = await this.transport.pull(cursor, PULL_PAGE);
      await this.db.transaction(async (tx) => {
        for (const record of res.records) {
          const pending = await tx.first<{ n: number }>(
            'SELECT count(*) AS n FROM outbox WHERE entity = ? AND entity_id = ?',
            [record.entity, record.entityId],
          );
          // Неотправленные локальные правки важнее: конфликт разрешится при их отправке.
          if (pending && pending.n > 0) continue;
          await this.applyServerRecord(tx, record.entity, record.entityId, record);
          applied++;
        }
        await setStateIn(tx, 'pull_cursor', String(res.nextCursor));
      });
      cursor = res.nextCursor;
      if (!res.hasMore) break;
    }
    return applied;
  }

  async status(): Promise<SyncStatus> {
    const counts = await this.db.all<{ status: string; n: number }>(
      'SELECT status, count(*) AS n FROM outbox GROUP BY status',
    );
    const conflicts = await this.db.first<{ n: number }>(
      'SELECT count(*) AS n FROM sync_conflicts',
    );
    const lastError = await this.getState('last_error');
    return {
      pending: counts.find((c) => c.status === 'pending')?.n ?? 0,
      failed: counts.find((c) => c.status === 'failed')?.n ?? 0,
      conflicts: conflicts?.n ?? 0,
      lastSyncAt: await this.getState('last_sync_at'),
      lastError: lastError ? lastError : null,
    };
  }

  async listConflicts(): Promise<SyncConflict[]> {
    const rows = await this.db.all<ConflictRow>('SELECT * FROM sync_conflicts ORDER BY created_at');
    return rows.map((r) => ({
      id: r.id,
      entity: r.entity,
      entityId: r.entity_id,
      local: parseJsonObject(r.local_data_json),
      server: parseJsonObject(r.server_data_json),
      serverVersion: r.server_version,
      createdAt: r.created_at,
    }));
  }

  /**
   * Ручное разрешение конфликта: 'server' — принять версию сервера,
   * 'local' — отправить свою версию поверх серверной.
   */
  async resolveConflict(conflictId: string, keep: 'local' | 'server'): Promise<void> {
    await this.db.transaction(async (tx) => {
      const c = await tx.first<ConflictRow>('SELECT * FROM sync_conflicts WHERE id = ?', [
        conflictId,
      ]);
      if (!c) return;
      await tx.run('DELETE FROM outbox WHERE entity = ? AND entity_id = ?', [
        c.entity,
        c.entity_id,
      ]);
      await tx.run('DELETE FROM sync_conflicts WHERE entity = ? AND entity_id = ?', [
        c.entity,
        c.entity_id,
      ]);
      const server = parseJsonObject(c.server_data_json);
      if (keep === 'server') {
        await this.applyServerRecord(tx, c.entity, c.entity_id, {
          version: c.server_version,
          deleted: server === null,
          data: server,
        });
        return;
      }
      const local = parseJsonObject(c.local_data_json);
      const nowIso = this.now().toISOString();
      await tx.run(
        `INSERT INTO outbox (change_id, entity, entity_id, op, base_version, data_json, client_updated_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
        [
          this.newId(),
          c.entity,
          c.entity_id,
          local ? 'upsert' : 'delete',
          c.server_version,
          local ? JSON.stringify(local) : null,
          nowIso,
          nowIso,
        ],
      );
      await tx.run(
        `UPDATE ${LOCAL_ENTITIES[c.entity].table} SET version = ?, sync_status = 'pending' WHERE id = ?`,
        [c.server_version, c.entity_id],
      );
    });
    this.bus?.emit('local');
  }

  // ───────────────────────── internals ─────────────────────────

  private async dueBatch(): Promise<{ changes: SyncChange[]; groups: Map<string, OutboxRow[]> }> {
    const nowIso = this.now().toISOString();
    const rows = await this.db.all<OutboxRow>(
      `SELECT rowid AS seq, change_id, entity, entity_id, op, base_version, data_json,
              client_updated_at, attempts, next_attempt_at
       FROM outbox WHERE status = 'pending'
         AND entity_id NOT IN (SELECT entity_id FROM outbox WHERE status = 'conflict')
       ORDER BY created_at, rowid LIMIT 2000`,
    );
    const groups = new Map<string, OutboxRow[]>();
    for (const r of rows) {
      const key = `${r.entity}:${r.entity_id}`;
      groups.set(key, [...(groups.get(key) ?? []), r]);
    }
    // Запись ждёт, пока не истечёт задержка самой поздней попытки любой её строки.
    for (const [key, group] of groups) {
      if (group.some((r) => r.next_attempt_at !== null && r.next_attempt_at > nowIso))
        groups.delete(key);
    }
    const changes = compactOutbox(
      rows
        .filter((r) => groups.has(`${r.entity}:${r.entity_id}`))
        .map((r): SyncChange => ({
          changeId: r.change_id,
          entity: r.entity,
          entityId: r.entity_id,
          op: r.op,
          baseVersion: r.base_version,
          data: parseJsonObject(r.data_json),
          clientUpdatedAt: r.client_updated_at,
        })),
    ).slice(0, SYNC_PUSH_MAX_CHANGES);
    return { changes, groups };
  }

  private async applyResult(
    change: SyncChange,
    rows: OutboxRow[],
    result: SyncChangeResult | undefined,
  ): Promise<keyof PushSummary> {
    const table = LOCAL_ENTITIES[change.entity].table;
    const ids = rows.map((r) => r.change_id);
    const inIds = `(${ids.map(() => '?').join(', ')})`;

    if (!result || (result.status === 'conflict' && result.resolution === 'retry')) {
      await this.reschedule(rows, result?.errorCode ?? 'NO_RESULT');
      return 'retried';
    }

    if (result.status === 'applied' || result.status === 'duplicate') {
      const version = result.version ?? change.baseVersion;
      await this.db.transaction(async (tx) => {
        await tx.run(`DELETE FROM outbox WHERE change_id IN ${inIds}`, ids);
        // Изменения, сделанные во время отправки, теперь основаны на новой версии.
        await tx.run('UPDATE outbox SET base_version = ? WHERE entity = ? AND entity_id = ?', [
          version,
          change.entity,
          change.entityId,
        ]);
        const left = await tx.first<{ n: number }>(
          'SELECT count(*) AS n FROM outbox WHERE entity = ? AND entity_id = ?',
          [change.entity, change.entityId],
        );
        await tx.run(`UPDATE ${table} SET version = ?, sync_status = ? WHERE id = ?`, [
          version,
          left && left.n > 0 ? 'pending' : 'synced',
          change.entityId,
        ]);
      });
      return 'applied';
    }

    if (result.status === 'rejected') {
      await this.db.transaction(async (tx) => {
        await tx.run(
          `UPDATE outbox SET status = 'failed', last_error = ? WHERE change_id IN ${inIds}`,
          [result.errorCode ?? 'REJECTED', ...ids],
        );
        await tx.run(`UPDATE ${table} SET sync_status = 'failed' WHERE id = ?`, [change.entityId]);
      });
      return 'rejected';
    }

    // conflict
    const server = toServerRecord(result.serverRecord);
    await this.db.transaction(async (tx) => {
      if (result.resolution === 'server_wins' && server) {
        await tx.run('DELETE FROM outbox WHERE entity = ? AND entity_id = ?', [
          change.entity,
          change.entityId,
        ]);
        await this.applyServerRecord(tx, change.entity, change.entityId, server);
        return;
      }
      await tx.run(
        `INSERT INTO sync_conflicts (id, entity, entity_id, local_data_json, server_data_json, server_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          this.newId(),
          change.entity,
          change.entityId,
          change.data ? JSON.stringify(change.data) : null,
          server && !server.deleted && server.data ? JSON.stringify(server.data) : null,
          server?.version ?? change.baseVersion,
          this.now().toISOString(),
        ],
      );
      await tx.run(`UPDATE outbox SET status = 'conflict' WHERE entity = ? AND entity_id = ?`, [
        change.entity,
        change.entityId,
      ]);
      await tx.run(`UPDATE ${table} SET sync_status = 'conflict' WHERE id = ?`, [change.entityId]);
    });
    return 'conflicts';
  }

  private async reschedule(rows: OutboxRow[], error: string): Promise<void> {
    if (rows.length === 0) return;
    const base = this.now().getTime();
    await this.db.transaction(async (tx) => {
      for (const r of rows) {
        const next = new Date(base + backoffDelayMs(r.attempts, 1000, 5 * 60_000, this.random));
        await tx.run(
          'UPDATE outbox SET attempts = attempts + 1, next_attempt_at = ?, last_error = ? WHERE change_id = ?',
          [next.toISOString(), error.slice(0, 200), r.change_id],
        );
      }
    });
  }

  private async applyServerRecord(
    tx: SqlExecutor,
    entity: SyncEntity,
    id: string,
    record: ServerRecord,
  ): Promise<void> {
    const table = LOCAL_ENTITIES[entity].table;
    const nowIso = this.now().toISOString();
    if (record.deleted || !record.data) {
      await tx.run(
        `UPDATE ${table} SET deleted_at = coalesce(deleted_at, ?), version = ?, sync_status = 'synced' WHERE id = ?`,
        [nowIso, record.version, id],
      );
      return;
    }
    const cols = dataToColumns(entity, record.data);
    await tx.run(
      `INSERT INTO ${table} (id, ${cols.map((c) => c.column).join(', ')}, version, sync_status, updated_at, deleted_at)
       VALUES (?, ${cols.map(() => '?').join(', ')}, ?, 'synced', ?, NULL)
       ON CONFLICT (id) DO UPDATE SET ${cols.map((c) => `${c.column} = excluded.${c.column}`).join(', ')},
         version = excluded.version, sync_status = 'synced', updated_at = excluded.updated_at, deleted_at = NULL`,
      [id, ...cols.map((c) => c.value), record.version, nowIso],
    );
  }

  private async getState(key: string): Promise<string | null> {
    const row = await this.db.first<{ value: string }>(
      'SELECT value FROM sync_state WHERE key = ?',
      [key],
    );
    return row?.value ?? null;
  }

  private setState(key: string, value: string): Promise<void> {
    return setStateIn(this.db, key, value);
  }
}

function groupKey(c: SyncChange): string {
  return `${c.entity}:${c.entityId}`;
}

async function setStateIn(tx: SqlExecutor, key: string, value: string): Promise<void> {
  await tx.run(
    'INSERT INTO sync_state (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    [key, value],
  );
}

function parseJsonObject(json: string | null): Record<string, unknown> | null {
  if (json === null) return null;
  const value: unknown = JSON.parse(json);
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function toServerRecord(raw: Record<string, unknown> | null | undefined): ServerRecord | null {
  if (!raw || typeof raw.version !== 'number') return null;
  const data = raw.data;
  return {
    version: raw.version,
    deleted: raw.deleted === true,
    data:
      data !== null && typeof data === 'object' && !Array.isArray(data)
        ? (data as Record<string, unknown>)
        : null,
  };
}
