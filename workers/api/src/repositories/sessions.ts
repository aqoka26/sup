import { nowIso } from '../lib/time';

export interface SessionRow {
  id: string;
  user_id: string;
  family_id: string;
  device_name: string | null;
  platform: string | null;
  created_at: string;
  last_used_at: string;
  expires_at: string;
  revoked_at: string | null;
  replaced_by: string | null;
}

export class SessionsRepository {
  constructor(private readonly db: D1Database) {}

  async create(input: {
    id: string;
    userId: string;
    refreshTokenHash: string;
    familyId: string;
    deviceName: string | null;
    platform: string | null;
    expiresAt: string;
  }): Promise<void> {
    const now = nowIso();
    await this.db
      .prepare(
        `INSERT INTO sessions (id, user_id, refresh_token_hash, family_id, device_name, platform, created_at, last_used_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        input.id,
        input.userId,
        input.refreshTokenHash,
        input.familyId,
        input.deviceName,
        input.platform,
        now,
        now,
        input.expiresAt,
      )
      .run();
  }

  async findByRefreshHash(hash: string): Promise<SessionRow | null> {
    return this.db
      .prepare(
        'SELECT id, user_id, family_id, device_name, platform, created_at, last_used_at, expires_at, revoked_at, replaced_by FROM sessions WHERE refresh_token_hash = ?',
      )
      .bind(hash)
      .first<SessionRow>();
  }

  async isActive(sessionId: string, userId: string): Promise<boolean> {
    const row = await this.db
      .prepare(
        'SELECT 1 AS ok FROM sessions WHERE id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > ?',
      )
      .bind(sessionId, userId, nowIso())
      .first<{ ok: number }>();
    return row !== null;
  }

  /**
   * Ротация refresh-токена: старая сессия помечается отозванной и ссылается на новую.
   * Условие `revoked_at IS NULL` делает операцию атомарной при гонке двух запросов.
   */
  async rotate(
    oldId: string,
    next: {
      id: string;
      userId: string;
      refreshTokenHash: string;
      familyId: string;
      deviceName: string | null;
      platform: string | null;
      expiresAt: string;
    },
  ): Promise<boolean> {
    const now = nowIso();
    const [revoke] = await this.db.batch([
      this.db
        .prepare(
          'UPDATE sessions SET revoked_at = ?, replaced_by = ?, last_used_at = ? WHERE id = ? AND revoked_at IS NULL',
        )
        .bind(now, next.id, now, oldId),
      this.db
        .prepare(
          // Отметка двухфакторной проверки переходит в новую сессию той же цепочки (срок — от исходной).
          `INSERT INTO sessions (id, user_id, refresh_token_hash, family_id, device_name, platform, created_at, last_used_at, expires_at, mfa_verified_at)
           SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT mfa_verified_at FROM sessions WHERE id = ?) WHERE changes() = 1`,
        )
        .bind(
          next.id,
          next.userId,
          next.refreshTokenHash,
          next.familyId,
          next.deviceName,
          next.platform,
          now,
          now,
          next.expiresAt,
          oldId,
        ),
    ]);
    return (revoke?.meta.changes ?? 0) === 1;
  }

  /** Отзыв всей цепочки при повторном использовании ротированного токена (признак кражи). */
  async revokeFamily(familyId: string): Promise<void> {
    await this.db
      .prepare('UPDATE sessions SET revoked_at = ? WHERE family_id = ? AND revoked_at IS NULL')
      .bind(nowIso(), familyId)
      .run();
  }

  async revoke(sessionId: string, userId: string): Promise<boolean> {
    const r = await this.db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL',
      )
      .bind(nowIso(), sessionId, userId)
      .run();
    return r.meta.changes === 1;
  }

  async revokeAll(userId: string, exceptSessionId?: string): Promise<number> {
    const r = await this.db
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id <> ?',
      )
      .bind(nowIso(), userId, exceptSessionId ?? '')
      .run();
    return r.meta.changes;
  }

  async listActive(userId: string): Promise<SessionRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT id, user_id, family_id, device_name, platform, created_at, last_used_at, expires_at, revoked_at, replaced_by
         FROM sessions WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ? ORDER BY last_used_at DESC`,
      )
      .bind(userId, nowIso())
      .all<SessionRow>();
    return results;
  }
}
