import { SignJWT, errors as joseErrors, jwtVerify } from 'jose';
import type { UserRole } from '@volt/types';
import { USER_ROLES } from '@volt/types';
import { ApiError } from '../errors';
import type { Env } from '../env';

const ISSUER = 'volt-fit-api';
const AUDIENCE = 'volt-fit-app';
const MIN_SECRET_LENGTH = 32;

function secretKey(env: Env): Uint8Array {
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < MIN_SECRET_LENGTH) {
    // Конфигурационная ошибка: не выдаём токены со слабым ключом.
    throw new ApiError('INTERNAL_ERROR', 'AUTH_SECRET is not configured');
  }
  return new TextEncoder().encode(env.AUTH_SECRET);
}

export interface AccessTokenClaims {
  sub: string;
  sid: string;
  roles: UserRole[];
  guest: boolean;
}

export function accessTokenTtlSec(env: Env): number {
  const n = Number(env.ACCESS_TOKEN_TTL_SEC);
  return Number.isInteger(n) && n >= 60 && n <= 3600 ? n : 900;
}

/** Короткоживущий access-токен (JWT HS256). Refresh-токены — непрозрачные случайные строки. */
export async function signAccessToken(env: Env, claims: AccessTokenClaims): Promise<string> {
  return new SignJWT({ sid: claims.sid, roles: claims.roles, guest: claims.guest })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${accessTokenTtlSec(env)}s`)
    .sign(secretKey(env));
}

export async function verifyAccessToken(env: Env, token: string): Promise<AccessTokenClaims> {
  try {
    const { payload } = await jwtVerify(token, secretKey(env), {
      issuer: ISSUER,
      audience: AUDIENCE,
      algorithms: ['HS256'],
    });
    const roles = Array.isArray(payload.roles)
      ? payload.roles.filter((r): r is UserRole =>
          (USER_ROLES as readonly string[]).includes(String(r)),
        )
      : [];
    if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string')
      throw new ApiError('UNAUTHORIZED');
    return { sub: payload.sub, sid: payload.sid, roles, guest: payload.guest === true };
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof joseErrors.JWTExpired) throw new ApiError('TOKEN_EXPIRED');
    throw new ApiError('UNAUTHORIZED');
  }
}
