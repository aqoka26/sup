import type { AuthProvider, UserRole, UserStatus } from '@volt/types';
import { nowIso } from '../lib/time';

export interface UserRow {
  id: string;
  email: string | null;
  email_verified: number;
  status: UserStatus;
  is_guest: number;
  created_at: string;
}

export interface CreateUserInput {
  email: string | null;
  emailVerified: boolean;
  isGuest: boolean;
  displayName: string;
  identity: { provider: AuthProvider; subject: string; passwordHash: string | null } | null;
}

/**
 * Репозиторий аккаунтов. Все запросы параметризованы; идентификатор пользователя
 * берётся только из проверенной сессии на уровне маршрутов.
 */
export class UsersRepository {
  constructor(private readonly db: D1Database) {}

  async findById(id: string): Promise<UserRow | null> {
    return this.db
      .prepare(
        'SELECT id, email, email_verified, status, is_guest, created_at FROM users WHERE id = ? AND deleted_at IS NULL',
      )
      .bind(id)
      .first<UserRow>();
  }

  async findByIdentity(
    provider: AuthProvider,
    subject: string,
  ): Promise<(UserRow & { password_hash: string | null }) | null> {
    return this.db
      .prepare(
        `SELECT u.id, u.email, u.email_verified, u.status, u.is_guest, u.created_at, i.password_hash
         FROM auth_identities i JOIN users u ON u.id = i.user_id
         WHERE i.provider = ? AND i.provider_subject = ? AND u.deleted_at IS NULL`,
      )
      .bind(provider, subject)
      .first();
  }

  async findByEmail(email: string): Promise<UserRow | null> {
    return this.db
      .prepare(
        'SELECT id, email, email_verified, status, is_guest, created_at FROM users WHERE lower(email) = lower(?) AND deleted_at IS NULL',
      )
      .bind(email)
      .first<UserRow>();
  }

  async getRoles(userId: string): Promise<UserRole[]> {
    const { results } = await this.db
      .prepare('SELECT role FROM user_roles WHERE user_id = ?')
      .bind(userId)
      .all<{ role: UserRole }>();
    return results.map((r) => r.role);
  }

  /** Создаёт пользователя, роль, профиль и (опционально) identity одной атомарной batch-операцией. */
  async create(input: CreateUserInput): Promise<{ userId: string; profileId: string }> {
    const userId = crypto.randomUUID();
    const profileId = crypto.randomUUID();
    const now = nowIso();
    const role: UserRole = input.isGuest ? 'guest' : 'user';
    const stmts: D1PreparedStatement[] = [
      this.db
        .prepare(
          'INSERT INTO users (id, email, email_verified, status, is_guest, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          userId,
          input.email,
          input.emailVerified ? 1 : 0,
          'active',
          input.isGuest ? 1 : 0,
          now,
          now,
        ),
      this.db
        .prepare('INSERT INTO user_roles (user_id, role, created_at) VALUES (?, ?, ?)')
        .bind(userId, role, now),
      this.db
        .prepare(
          'INSERT INTO profiles (id, user_id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .bind(profileId, userId, input.displayName.slice(0, 60), now, now),
      this.db
        .prepare(
          "INSERT INTO sync_changes (user_id, entity, entity_id, version, op, change_id, created_at) VALUES (?, 'profiles', ?, 1, 'upsert', NULL, ?)",
        )
        .bind(userId, profileId, now),
    ];
    if (input.identity) {
      stmts.push(
        this.db
          .prepare(
            'INSERT INTO auth_identities (id, user_id, provider, provider_subject, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .bind(
            crypto.randomUUID(),
            userId,
            input.identity.provider,
            input.identity.subject,
            input.identity.passwordHash,
            now,
            now,
          ),
      );
    }
    await this.db.batch(stmts);
    return { userId, profileId };
  }

  /**
   * Превращает гостевой аккаунт в зарегистрированный, сохраняя все данные
   * (перенос гостевых данных без копирования).
   */
  async upgradeGuest(
    userId: string,
    input: {
      email: string | null;
      emailVerified: boolean;
      identity: { provider: AuthProvider; subject: string; passwordHash: string | null };
    },
  ): Promise<void> {
    const now = nowIso();
    await this.db.batch([
      this.db
        .prepare(
          'UPDATE users SET email = ?, email_verified = ?, is_guest = 0, updated_at = ? WHERE id = ? AND is_guest = 1',
        )
        .bind(input.email, input.emailVerified ? 1 : 0, now, userId),
      this.db.prepare("DELETE FROM user_roles WHERE user_id = ? AND role = 'guest'").bind(userId),
      this.db
        .prepare(
          "INSERT OR IGNORE INTO user_roles (user_id, role, created_at) VALUES (?, 'user', ?)",
        )
        .bind(userId, now),
      this.db
        .prepare(
          'INSERT INTO auth_identities (id, user_id, provider, provider_subject, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .bind(
          crypto.randomUUID(),
          userId,
          input.identity.provider,
          input.identity.subject,
          input.identity.passwordHash,
          now,
          now,
        ),
    ]);
  }

  async touchLastSeen(userId: string): Promise<void> {
    await this.db
      .prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
      .bind(nowIso(), userId)
      .run();
  }

  /** Возвращает ключи приватных файлов пользователя в R2 (для удаления аккаунта). */
  async listPrivateMediaKeys(userId: string): Promise<string[]> {
    const { results } = await this.db
      .prepare(
        "SELECT bucket_key FROM media_files WHERE owner_id = ? AND visibility = 'private' AND status <> 'deleted'",
      )
      .bind(userId)
      .all<{ bucket_key: string }>();
    return results.map((r) => r.bucket_key);
  }

  /** Полное удаление: каскад внешних ключей удаляет все пользовательские строки. */
  async hardDelete(userId: string, requestId: string): Promise<void> {
    const now = nowIso();
    await this.db.batch([
      // Журнал аудита не содержит персональных данных и не связан каскадом.
      this.db
        .prepare(
          "INSERT INTO audit_logs (id, actor_id, action, target_type, target_id, details_json, request_id, created_at) VALUES (?, NULL, 'account.deleted', 'user', ?, NULL, ?, ?)",
        )
        .bind(crypto.randomUUID(), userId, requestId, now),
      this.db.prepare('DELETE FROM users WHERE id = ?').bind(userId),
    ]);
  }
}
