import { base64UrlDecode, base64UrlEncode } from './crypto';

/**
 * TOTP (RFC 6238: HMAC-SHA1, шаг 30 с, 6 цифр) для входа в административную панель.
 * Секрет хранится зашифрованным (AES-GCM, ключ из AUTH_SECRET через HKDF).
 */

const STEP_SEC = 30;
const DIGITS = 6;
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const enc = new TextEncoder();

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Uint8Array {
  const clean = s.toUpperCase().replace(/[\s=]/g, '');
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('invalid base32');
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

export function newTotpSecret(): string {
  return base32Encode(crypto.getRandomValues(new Uint8Array(20)));
}

export const totpStep = (nowMs: number) => Math.floor(nowMs / 1000 / STEP_SEC);

export async function totpCode(secretB32: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    base32Decode(secretB32),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const msg = new Uint8Array(8);
  new DataView(msg.buffer).setBigUint64(0, BigInt(step));
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg));
  const off = h[h.length - 1]! & 15;
  const bin = ((h[off]! & 0x7f) << 24) | (h[off + 1]! << 16) | (h[off + 2]! << 8) | h[off + 3]!;
  return String(bin % 10 ** DIGITS).padStart(DIGITS, '0');
}

/**
 * Проверка кода с допуском ±1 шаг (расхождение часов). Возвращает принятый шаг или null.
 * Шаг не больше уже использованного отклоняется — один код нельзя применить дважды.
 */
export async function verifyTotp(
  secretB32: string,
  code: string,
  nowMs: number,
  lastStep: number,
): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const now = totpStep(nowMs);
  for (const step of [now - 1, now, now + 1]) {
    if (step <= lastStep) continue;
    if ((await totpCode(secretB32, step)) === code) return step;
  }
  return null;
}

export function otpauthUri(
  secretB32: string,
  account: string,
  issuer = 'VOLT FIT AI Admin',
): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secretB32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SEC}`;
}

async function aesKey(authSecret: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(authSecret), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('volt-admin-mfa'), info: enc.encode('totp') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function encryptSecret(authSecret: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      await aesKey(authSecret),
      enc.encode(secret),
    ),
  );
  return `${base64UrlEncode(iv)}.${base64UrlEncode(ct)}`;
}

export async function decryptSecret(authSecret: string, stored: string): Promise<string> {
  const [iv, ct] = stored.split('.');
  if (!iv || !ct) throw new Error('bad secret');
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64UrlDecode(iv) },
    await aesKey(authSecret),
    base64UrlDecode(ct),
  );
  return new TextDecoder().decode(pt);
}
