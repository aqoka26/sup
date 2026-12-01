import type { UserRole } from '@volt/types';
import type { Env } from '../env';
import { ApiError } from '../errors';
import { accessTokenTtlSec, signAccessToken } from '../auth/tokens';
import { parseClientIds, verifyGoogleIdToken } from '../auth/google';
import type { JWTVerifyGetKey } from 'jose';
import { SessionsRepository } from '../repositories/sessions';
import { UsersRepository } from '../repositories/users';
import type { UserRow } from '../repositories/users';
import {
  DUMMY_PASSWORD_HASH,
  hashPassword,
  randomToken,
  sha256Hex,
  verifyPassword,
} from '../security/crypto';
import { addSecondsIso } from '../lib/time';

export interface DeviceInfo {
  deviceName?: string | undefined;
  platform?: 'android' | 'ios' | 'web' | undefined;
  /** Версия принятых условий и политики конфиденциальности (только при входе и регистрации). */
  acceptedTerms?: string | undefined;
}

export interface SessionTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: string;
  user: {
    id: string;
    roles: UserRole[];
    isGuest: boolean;
    email: string | null;
    emailVerified: boolean;
  };
}

function refreshTtlSec(env: Env): number {
  const days = Number(env.REFRESH_TOKEN_TTL_DAYS);
  return (Number.isInteger(days) && days >= 1 && days <= 365 ? days : 60) * 86_400;
}

export class AuthService {
  private readonly users: UsersRepository;
  private readonly sessions: SessionsRepository;

  constructor(
    private readonly env: Env,
    /** Подменяемый набор ключей Google — только для тестов. */
    private readonly googleKeySet?: JWTVerifyGetKey,
  ) {
    this.users = new UsersRepository(env.DB);
    this.sessions = new SessionsRepository(env.DB);
  }

  private assertActive(user: Pick<UserRow, 'status'>): void {
    if (user.status === 'blocked') throw new ApiError('ACCOUNT_BLOCKED');
    if (user.status === 'pending_deletion')
      throw new ApiError('FORBIDDEN', 'Аккаунт находится в процессе удаления');
  }

  /** Согласие с условиями и политикой: новая запись только для новой версии документов. */
  private async recordLegalAcceptance(userId: string, version: string): Promise<void> {
    const now = new Date().toISOString();
    await this.env.DB.batch(
      (['terms', 'privacy_policy'] as const).map((type) =>
        this.env.DB.prepare(
          `INSERT INTO user_consents (id, user_id, consent_type, granted, document_version, created_at)
           SELECT ?, ?, ?, 1, ?, ?
           WHERE NOT EXISTS (SELECT 1 FROM user_consents
                             WHERE user_id = ? AND consent_type = ? AND document_version = ? AND granted = 1)`,
        ).bind(crypto.randomUUID(), userId, type, version, now, userId, type, version),
      ),
    );
  }

  private async issue(
    user: UserRow,
    device: DeviceInfo,
    familyId?: string,
    rotateFrom?: string,
  ): Promise<SessionTokens> {
    const roles = await this.users.getRoles(user.id);
    const refreshToken = randomToken(32);
    const sessionId = crypto.randomUUID();
    const expiresAt = addSecondsIso(refreshTtlSec(this.env));
    const record = {
      id: sessionId,
      userId: user.id,
      refreshTokenHash: await sha256Hex(refreshToken),
      familyId: familyId ?? crypto.randomUUID(),
      deviceName: device.deviceName ?? null,
      platform: device.platform ?? null,
      expiresAt,
    };
    if (rotateFrom) {
      const rotated = await this.sessions.rotate(rotateFrom, record);
      if (!rotated) {
        // Параллельное использование одного refresh-токена: считаем повтором.
        await this.sessions.revokeFamily(record.familyId);
        throw new ApiError('UNAUTHORIZED', 'Сессия недействительна, войди снова');
      }
    } else {
      await this.sessions.create(record);
    }
    // Вход и обновление токена (каждые ~15 минут) — отметка активности для метрик панели.
    await this.users.touchLastSeen(user.id);
    if (device.acceptedTerms) await this.recordLegalAcceptance(user.id, device.acceptedTerms);
    const isGuest = user.is_guest === 1;
    const accessToken = await signAccessToken(this.env, {
      sub: user.id,
      sid: sessionId,
      roles,
      guest: isGuest,
    });
    return {
      accessToken,
      accessTokenExpiresIn: accessTokenTtlSec(this.env),
      refreshToken,
      refreshTokenExpiresAt: expiresAt,
      user: {
        id: user.id,
        roles,
        isGuest,
        email: user.email,
        emailVerified: user.email_verified === 1,
      },
    };
  }

  /** Гостевой аккаунт: работает с облаком только после регистрации для дорогих функций. */
  async signInGuest(device: DeviceInfo): Promise<SessionTokens> {
    const { userId } = await this.users.create({
      email: null,
      emailVerified: false,
      isGuest: true,
      displayName: '',
      identity: null,
    });
    const user = await this.users.findById(userId);
    if (!user) throw new ApiError('INTERNAL_ERROR');
    return this.issue(user, device);
  }

  async signInWithGoogle(
    input: { idToken: string; nonce?: string | undefined } & DeviceInfo,
    guestUserId?: string,
  ): Promise<SessionTokens & { created: boolean; upgradedGuest: boolean }> {
    const identity = await verifyGoogleIdToken(
      input.idToken,
      parseClientIds(this.env.GOOGLE_CLIENT_IDS),
      {
        nonce: input.nonce,
        ...(this.googleKeySet ? { keySet: this.googleKeySet } : {}),
      },
    );
    const existing = await this.users.findByIdentity('google', identity.sub);
    if (existing) {
      this.assertActive(existing);
      return { ...(await this.issue(existing, input)), created: false, upgradedGuest: false };
    }
    // Не связываем аккаунты автоматически по email: это защищает от захвата аккаунта.
    if (identity.email && (await this.users.findByEmail(identity.email)))
      throw new ApiError('EMAIL_TAKEN');
    const email = identity.emailVerified ? identity.email : null;
    const ident = { provider: 'google' as const, subject: identity.sub, passwordHash: null };
    if (guestUserId) {
      await this.users.upgradeGuest(guestUserId, {
        email,
        emailVerified: identity.emailVerified,
        identity: ident,
      });
      const upgraded = await this.users.findById(guestUserId);
      if (!upgraded) throw new ApiError('NOT_FOUND');
      return { ...(await this.issue(upgraded, input)), created: false, upgradedGuest: true };
    }
    const { userId } = await this.users.create({
      email,
      emailVerified: identity.emailVerified,
      isGuest: false,
      displayName: identity.name ?? '',
      identity: ident,
    });
    const user = await this.users.findById(userId);
    if (!user) throw new ApiError('INTERNAL_ERROR');
    return { ...(await this.issue(user, input)), created: true, upgradedGuest: false };
  }

  async registerWithEmail(
    input: { email: string; password: string; displayName?: string | undefined } & DeviceInfo,
    guestUserId?: string,
  ): Promise<SessionTokens & { upgradedGuest: boolean }> {
    if (await this.users.findByEmail(input.email)) throw new ApiError('EMAIL_TAKEN');
    const passwordHash = await hashPassword(input.password);
    const ident = { provider: 'email' as const, subject: input.email, passwordHash };
    let userId: string;
    if (guestUserId) {
      await this.users.upgradeGuest(guestUserId, {
        email: input.email,
        emailVerified: false,
        identity: ident,
      });
      userId = guestUserId;
    } else {
      ({ userId } = await this.users.create({
        email: input.email,
        emailVerified: false,
        isGuest: false,
        displayName: input.displayName ?? '',
        identity: ident,
      }));
    }
    const user = await this.users.findById(userId);
    if (!user) throw new ApiError('INTERNAL_ERROR');
    return { ...(await this.issue(user, input)), upgradedGuest: Boolean(guestUserId) };
  }

  async loginWithEmail(
    input: { email: string; password: string } & DeviceInfo,
  ): Promise<SessionTokens> {
    const user = await this.users.findByIdentity('email', input.email);
    // Хэш проверяется всегда, чтобы время ответа не раскрывало наличие аккаунта.
    const ok = await verifyPassword(input.password, user?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!user || !ok) throw new ApiError('INVALID_CREDENTIALS');
    this.assertActive(user);
    return this.issue(user, input);
  }

  async refresh(refreshToken: string, device: DeviceInfo): Promise<SessionTokens> {
    const session = await this.sessions.findByRefreshHash(await sha256Hex(refreshToken));
    if (!session) throw new ApiError('UNAUTHORIZED');
    if (session.revoked_at) {
      // Повторное использование уже ротированного токена → отзываем всю цепочку.
      if (session.replaced_by) await this.sessions.revokeFamily(session.family_id);
      throw new ApiError('UNAUTHORIZED', 'Сессия недействительна, войди снова');
    }
    if (session.expires_at <= new Date().toISOString()) throw new ApiError('TOKEN_EXPIRED');
    const user = await this.users.findById(session.user_id);
    if (!user) throw new ApiError('UNAUTHORIZED');
    this.assertActive(user);
    return this.issue(
      user,
      {
        deviceName: device.deviceName ?? session.device_name ?? undefined,
        platform: device.platform ?? (session.platform as DeviceInfo['platform']),
      },
      session.family_id,
      session.id,
    );
  }
}
