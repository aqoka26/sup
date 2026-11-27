import type { SyncChange, SyncChangeResult, SyncEntity, SyncPullRecord } from '@volt/types';
import { resolveConflict } from '@volt/calculations';
import { parseSyncData } from '@volt/validation';
import { nowIso } from '../lib/time';
import { ENTITY_DEFS, rowToData, toColumnValue } from './sync-entities';
import type { EntityDef } from './sync-entities';

type Row = Record<string, unknown> & {
  id: string;
  user_id: string;
  version: number;
  updated_at: string;
  deleted_at: string | null;
};

const D1_MAX_PARAMS = 90;

/**
 * Серверная сторона синхронизации.
 *
 * Гарантии:
 *  - Владение: запись чужого пользователя никогда не читается и не изменяется (ответ NOT_FOUND).
 *  - Идемпотентность: changeId применяется не более одного раза (уникальный индекс sync_changes).
 *  - Оптимистическая блокировка: UPDATE ... WHERE version = base; запись в журнал изменений
 *    выполняется только если строка действительно изменена (`WHERE changes() = 1`) в той же
 *    транзакции D1 batch.
 */
export class SyncRepository {
  constructor(private readonly db: D1Database) {}

  private async loadRow(def: EntityDef, id: string): Promise<Row | null> {
    return this.db.prepare(`SELECT * FROM ${def.table} WHERE id = ?`).bind(id).first<Row>();
  }

  private async loadMeasurementValues(ids: string[]): Promise<Map<string, unknown[]>> {
    const map = new Map<string, unknown[]>();
    for (let i = 0; i < ids.length; i += D1_MAX_PARAMS) {
      const chunk = ids.slice(i, i + D1_MAX_PARAMS);
      const { results } = await this.db
        .prepare(
          `SELECT measurement_id, metric, side, value, unit, method FROM body_measurement_values
           WHERE measurement_id IN (${chunk.map(() => '?').join(',')}) ORDER BY metric, side`,
        )
        .bind(...chunk)
        .all<{
          measurement_id: string;
          metric: string;
          side: string;
          value: number;
          unit: string;
          method: string | null;
        }>();
      for (const r of results) {
        const list = map.get(r.measurement_id) ?? [];
        list.push({
          metric: r.metric,
          side: r.side,
          value: r.value,
          unit: r.unit,
          method: r.method,
        });
        map.set(r.measurement_id, list);
      }
    }
    return map;
  }

  private async recordData(def: EntityDef, row: Row): Promise<Record<string, unknown>> {
    const data = rowToData(def, row);
    if (def.table === 'body_measurements') {
      data.values = (await this.loadMeasurementValues([row.id])).get(row.id) ?? [];
    }
    return data;
  }

  private async serverRecord(def: EntityDef, row: Row) {
    return {
      version: row.version,
      deleted: row.deleted_at !== null,
      data: row.deleted_at ? null : await this.recordData(def, row),
    };
  }

  private async checkRefs(
    def: EntityDef,
    data: Record<string, unknown>,
    userId: string,
  ): Promise<string | null> {
    for (const ref of def.refs) {
      const value = data[ref.field];
      if (value === null || value === undefined) continue;
      const ok = await this.db.prepare(ref.sql).bind(String(value), userId).first();
      if (!ok) return ref.field;
    }
    return null;
  }

  async push(userId: string, change: SyncChange): Promise<SyncChangeResult> {
    const base = { changeId: change.changeId };
    const dup = await this.db
      .prepare('SELECT version FROM sync_changes WHERE user_id = ? AND change_id = ?')
      .bind(userId, change.changeId)
      .first<{ version: number }>();
    if (dup) return { ...base, status: 'duplicate', version: dup.version };

    const def = ENTITY_DEFS[change.entity];
    const row = await this.loadRow(def, change.entityId);
    if (row && row.user_id !== userId)
      return { ...base, status: 'rejected', errorCode: 'NOT_FOUND' };

    let data: Record<string, unknown> | null = null;
    if (change.op === 'delete') {
      if (!def.deletable) return { ...base, status: 'rejected', errorCode: 'NOT_DELETABLE' };
      if (!row) return { ...base, status: 'applied', version: 0 };
      if (row.deleted_at) return { ...base, status: 'applied', version: row.version };
    } else {
      const parsed = parseSyncData(change.entity, change.data);
      if (!parsed.success) return { ...base, status: 'rejected', errorCode: 'VALIDATION_ERROR' };
      data = parsed.data as Record<string, unknown>;
      if (!row && !def.creatable)
        return { ...base, status: 'rejected', errorCode: 'NOT_CREATABLE' };
      const badRef = await this.checkRefs(def, data, userId);
      if (badRef)
        return { ...base, status: 'rejected', errorCode: `REFERENCE_NOT_FOUND:${badRef}` };
    }

    let guardVersion: number | null = row ? row.version : null;
    let deleted = change.op === 'delete';
    if (row && change.baseVersion !== row.version) {
      const server = {
        version: row.version,
        deleted: row.deleted_at !== null,
        data: row.deleted_at ? null : await this.recordData(def, row),
        updatedAt: row.updated_at,
      };
      const resolution = resolveConflict(
        { entity: change.entity, op: change.op, data, clientUpdatedAt: change.clientUpdatedAt },
        server,
      );
      if (resolution.kind === 'manual') {
        await this.db
          .prepare(
            `INSERT INTO sync_conflicts (id, user_id, entity, entity_id, change_id, client_data_json, server_version, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`,
          )
          .bind(
            crypto.randomUUID(),
            userId,
            change.entity,
            change.entityId,
            change.changeId,
            data ? JSON.stringify(data) : null,
            row.version,
            nowIso(),
          )
          .run();
        return {
          ...base,
          status: 'conflict',
          resolution: 'manual',
          serverRecord: { version: server.version, deleted: server.deleted, data: server.data },
        };
      }
      if (resolution.kind === 'keep_server') {
        return {
          ...base,
          status: 'conflict',
          resolution: 'server_wins',
          serverRecord: { version: server.version, deleted: server.deleted, data: server.data },
        };
      }
      data = resolution.data;
      deleted = resolution.deleted;
      guardVersion = row.version;
    }

    try {
      await this.write(userId, def, change, data, deleted, guardVersion, row !== null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/UNIQUE|CHECK|FOREIGN KEY|constraint/i.test(msg))
        return { ...base, status: 'rejected', errorCode: 'CONSTRAINT_VIOLATION' };
      throw err;
    }

    const applied = await this.db
      .prepare('SELECT version FROM sync_changes WHERE user_id = ? AND change_id = ?')
      .bind(userId, change.changeId)
      .first<{ version: number }>();
    if (applied) return { ...base, status: 'applied', version: applied.version };
    const current = await this.loadRow(def, change.entityId);
    return {
      ...base,
      status: 'conflict',
      resolution: 'retry',
      serverRecord:
        current && current.user_id === userId ? await this.serverRecord(def, current) : null,
    };
  }

  private async write(
    userId: string,
    def: EntityDef,
    change: SyncChange,
    data: Record<string, unknown> | null,
    deleted: boolean,
    guardVersion: number | null,
    exists: boolean,
  ): Promise<void> {
    const now = nowIso();
    const stmts: D1PreparedStatement[] = [];
    const newVersion = exists ? (guardVersion ?? 0) + 1 : 1;
    const guardSql = exists
      ? `EXISTS (SELECT 1 FROM ${def.table} WHERE id = ? AND user_id = ? AND version = ?)`
      : `NOT EXISTS (SELECT 1 FROM ${def.table} WHERE id = ?)`;
    const guardParams = exists ? [change.entityId, userId, guardVersion] : [change.entityId];

    // Одна активная цель: остальные деактивируются в той же транзакции.
    if (def.table === 'user_goals' && data?.isActive === true && !deleted) {
      const others = `FROM user_goals WHERE user_id = ? AND id <> ? AND is_active = 1 AND deleted_at IS NULL AND ${guardSql}`;
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO sync_changes (user_id, entity, entity_id, version, op, change_id, created_at) SELECT ?, 'user_goals', id, version + 1, 'upsert', NULL, ? ${others}`,
          )
          .bind(userId, now, userId, change.entityId, ...guardParams),
        this.db
          .prepare(
            `UPDATE user_goals SET is_active = 0, version = version + 1, updated_at = ? WHERE user_id = ? AND id <> ? AND is_active = 1 AND deleted_at IS NULL AND ${guardSql}`,
          )
          .bind(now, userId, change.entityId, ...guardParams),
      );
    }

    if (deleted) {
      stmts.push(
        this.db
          .prepare(
            `UPDATE ${def.table} SET version = version + 1, updated_at = ?, deleted_at = ? WHERE id = ? AND user_id = ? AND version = ?`,
          )
          .bind(now, now, change.entityId, userId, guardVersion),
      );
    } else if (exists) {
      const sets = def.columns.map((col) => `${col.column} = ?`).join(', ');
      const values = def.columns.map((col) => toColumnValue(col.kind, data?.[col.field]));
      stmts.push(
        this.db
          .prepare(
            `UPDATE ${def.table} SET ${sets}, version = version + 1, updated_at = ?, deleted_at = NULL WHERE id = ? AND user_id = ? AND version = ?`,
          )
          .bind(...values, now, change.entityId, userId, guardVersion),
      );
    } else {
      const cols = [
        'id',
        'user_id',
        ...def.columns.map((col) => col.column),
        'version',
        'created_at',
        'updated_at',
      ];
      const values = [
        change.entityId,
        userId,
        ...def.columns.map((col) => toColumnValue(col.kind, data?.[col.field])),
        1,
        now,
        now,
      ];
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO ${def.table} (${cols.join(', ')}) SELECT ${cols.map(() => '?').join(', ')} WHERE NOT EXISTS (SELECT 1 FROM ${def.table} WHERE id = ?)`,
          )
          .bind(...values, change.entityId),
      );
    }
    // Запись в журнал только если основная операция изменила строку.
    stmts.push(
      this.db
        .prepare(
          'INSERT INTO sync_changes (user_id, entity, entity_id, version, op, change_id, created_at) SELECT ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1',
        )
        .bind(
          userId,
          change.entity,
          change.entityId,
          newVersion,
          deleted ? 'delete' : 'upsert',
          change.changeId,
          now,
        ),
    );

    if (def.table === 'body_measurements' && !deleted && data) {
      const applied = 'EXISTS (SELECT 1 FROM sync_changes WHERE user_id = ? AND change_id = ?)';
      stmts.push(
        this.db
          .prepare(`DELETE FROM body_measurement_values WHERE measurement_id = ? AND ${applied}`)
          .bind(change.entityId, userId, change.changeId),
      );
      const values = Array.isArray(data.values) ? (data.values as Record<string, unknown>[]) : [];
      for (const v of values) {
        stmts.push(
          this.db
            .prepare(
              `INSERT INTO body_measurement_values (id, measurement_id, metric, side, value, unit, method)
               SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${applied}`,
            )
            .bind(
              crypto.randomUUID(),
              change.entityId,
              String(v.metric),
              String(v.side ?? 'none'),
              Number(v.value),
              String(v.unit),
              v.method == null ? null : String(v.method),
              userId,
              change.changeId,
            ),
        );
      }
    }
    await this.db.batch(stmts);
  }

  async pull(
    userId: string,
    cursor: number,
    limit: number,
  ): Promise<{ records: SyncPullRecord[]; nextCursor: number; hasMore: boolean }> {
    const { results } = await this.db
      .prepare(
        'SELECT seq, entity, entity_id FROM sync_changes WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?',
      )
      .bind(userId, cursor, limit + 1)
      .all<{ seq: number; entity: SyncEntity; entity_id: string }>();
    const hasMore = results.length > limit;
    const page = results.slice(0, limit);
    const nextCursor = page.length ? page[page.length - 1]!.seq : cursor;

    // Последнее изменение по каждой записи на этой странице.
    const latest = new Map<string, { seq: number; entity: SyncEntity; id: string }>();
    for (const r of page)
      latest.set(`${r.entity}:${r.entity_id}`, { seq: r.seq, entity: r.entity, id: r.entity_id });
    const byEntity = new Map<SyncEntity, string[]>();
    for (const v of latest.values())
      byEntity.set(v.entity, [...(byEntity.get(v.entity) ?? []), v.id]);

    const rows = new Map<string, Row>();
    for (const [entity, ids] of byEntity) {
      const def = ENTITY_DEFS[entity];
      if (!def) continue;
      for (let i = 0; i < ids.length; i += D1_MAX_PARAMS) {
        const chunk = ids.slice(i, i + D1_MAX_PARAMS);
        const { results: found } = await this.db
          .prepare(
            `SELECT * FROM ${def.table} WHERE user_id = ? AND id IN (${chunk.map(() => '?').join(',')})`,
          )
          .bind(userId, ...chunk)
          .all<Row>();
        for (const r of found) rows.set(`${entity}:${r.id}`, r);
      }
    }
    const measurementIds = [...rows.entries()]
      .filter(([k, r]) => k.startsWith('body_measurements:') && !r.deleted_at)
      .map(([, r]) => r.id);
    const values = measurementIds.length
      ? await this.loadMeasurementValues(measurementIds)
      : new Map<string, unknown[]>();

    const records: SyncPullRecord[] = [...latest.values()]
      .sort((a, b) => a.seq - b.seq)
      .map(({ seq, entity, id }) => {
        const row = rows.get(`${entity}:${id}`);
        if (!row || row.deleted_at)
          return {
            entity,
            entityId: id,
            version: row?.version ?? 0,
            deleted: true,
            data: null,
            seq,
          };
        const data = rowToData(ENTITY_DEFS[entity], row);
        if (entity === 'body_measurements') data.values = values.get(id) ?? [];
        return { entity, entityId: id, version: row.version, deleted: false, data, seq };
      });
    return { records, nextCursor, hasMore };
  }

  async status(userId: string): Promise<{ latestCursor: number; openConflicts: number }> {
    const [cursorRow, conflictRow] = await Promise.all([
      this.db
        .prepare('SELECT coalesce(max(seq), 0) AS seq FROM sync_changes WHERE user_id = ?')
        .bind(userId)
        .first<{ seq: number }>(),
      this.db
        .prepare("SELECT count(*) AS n FROM sync_conflicts WHERE user_id = ? AND status = 'open'")
        .bind(userId)
        .first<{ n: number }>(),
    ]);
    return { latestCursor: cursorRow?.seq ?? 0, openConflicts: conflictRow?.n ?? 0 };
  }
}
