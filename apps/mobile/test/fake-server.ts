import type { SyncChange, SyncChangeResult, SyncPullRecord } from '@volt/types';
import type { SyncTransport } from '../src/core/sync/engine';

interface ServerRow {
  entity: SyncChange['entity'];
  version: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
}

/**
 * Упрощённый сервер синхронизации для тестов клиента: идемпотентность по changeId,
 * оптимистическая блокировка по baseVersion, журнал изменений с курсором.
 * Поведение при конфликте задаётся `onConflict`.
 */
export class FakeSyncServer implements SyncTransport {
  rows = new Map<string, ServerRow>();
  log: { seq: number; entity: SyncChange['entity']; id: string }[] = [];
  applied = new Map<string, number>();
  pushes: SyncChange[][] = [];
  failNextPush: Error | null = null;
  onConflict: (change: SyncChange, row: ServerRow) => SyncChangeResult['resolution'] = () =>
    'manual';
  reject = new Set<string>();

  seed(entity: SyncChange['entity'], id: string, data: Record<string, unknown>): void {
    const row = this.rows.get(id);
    const version = (row?.version ?? 0) + 1;
    this.rows.set(id, { entity, version, deleted: false, data });
    this.log.push({ seq: this.log.length + 1, entity, id });
  }

  async push(changes: SyncChange[]): Promise<{ results: SyncChangeResult[] }> {
    this.pushes.push(changes);
    if (this.failNextPush) {
      const err = this.failNextPush;
      this.failNextPush = null;
      throw err;
    }
    const results: SyncChangeResult[] = [];
    for (const c of changes) {
      const dup = this.applied.get(c.changeId);
      if (dup !== undefined) {
        results.push({ changeId: c.changeId, status: 'duplicate', version: dup });
        continue;
      }
      if (this.reject.has(c.entityId)) {
        results.push({ changeId: c.changeId, status: 'rejected', errorCode: 'VALIDATION_ERROR' });
        continue;
      }
      const row = this.rows.get(c.entityId);
      if (row && row.version !== c.baseVersion) {
        const resolution = this.onConflict(c, row);
        if (resolution !== 'manual' && resolution !== 'server_wins' && resolution !== 'retry') {
          // undefined — применить поверх (last writer wins)
        } else {
          results.push({
            changeId: c.changeId,
            status: 'conflict',
            resolution,
            serverRecord: { version: row.version, deleted: row.deleted, data: row.data },
          });
          continue;
        }
      }
      const version = (row?.version ?? 0) + 1;
      this.rows.set(c.entityId, {
        entity: c.entity,
        version,
        deleted: c.op === 'delete',
        data: c.op === 'delete' ? null : c.data,
      });
      this.log.push({ seq: this.log.length + 1, entity: c.entity, id: c.entityId });
      this.applied.set(c.changeId, version);
      results.push({ changeId: c.changeId, status: 'applied', version });
    }
    return { results };
  }

  async pull(cursor: number, limit: number) {
    const page = this.log.filter((l) => l.seq > cursor).slice(0, limit);
    const hasMore = this.log.filter((l) => l.seq > cursor).length > limit;
    const records: SyncPullRecord[] = page.map((l) => {
      const row = this.rows.get(l.id)!;
      return {
        entity: l.entity,
        entityId: l.id,
        version: row.version,
        deleted: row.deleted,
        data: row.deleted ? null : row.data,
        seq: l.seq,
      };
    });
    return { records, nextCursor: page.length ? page[page.length - 1]!.seq : cursor, hasMore };
  }
}
