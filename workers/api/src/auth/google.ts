import { createRemoteJWKSet, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { ApiError } from '../errors';

/** Google OpenID Connect: https://developers.google.com/identity/openid-connect/openid-connect */
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];

let remoteJwks: JWTVerifyGetKey | null = null;
function googleJwks(): JWTVerifyGetKey {
  // jose кэширует ключи и учитывает Cache-Control; объект живёт в пределах изолята.
  remoteJwks ??= createRemoteJWKSet(new URL(GOOGLE_JWKS_URL));
  return remoteJwks;
}

export interface GoogleIdentity {
  sub: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

export function parseClientIds(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Проверяет Google ID token: подпись (JWKS Google), issuer, audience (наши client ID),
 * срок действия и, при наличии, nonce.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  clientIds: string[],
  opts: { nonce?: string | undefined; keySet?: JWTVerifyGetKey } = {},
): Promise<GoogleIdentity> {
  if (clientIds.length === 0) throw new ApiError('GOOGLE_NOT_CONFIGURED');
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, opts.keySet ?? googleJwks(), {
      issuer: GOOGLE_ISSUERS,
      audience: clientIds,
      algorithms: ['RS256'],
      clockTolerance: 60,
    }));
  } catch {
    throw new ApiError('UNAUTHORIZED', 'Не удалось подтвердить вход через Google');
  }
  if (opts.nonce !== undefined && payload.nonce !== opts.nonce) {
    throw new ApiError('UNAUTHORIZED', 'Не удалось подтвердить вход через Google');
  }
  if (typeof payload.sub !== 'string' || payload.sub.length === 0)
    throw new ApiError('UNAUTHORIZED');
  return {
    sub: payload.sub,
    email: typeof payload.email === 'string' ? payload.email.toLowerCase() : null,
    emailVerified: payload.email_verified === true,
    name: typeof payload.name === 'string' ? payload.name.slice(0, 60) : null,
  };
}
