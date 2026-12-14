import crypto from 'node:crypto';
import type { PermissionCode } from '../shared-types/index.ts';
import { getRuntimeConfig } from '../configuration/index.ts';

export function generateNumericOtp(length = 6): string {
  const max = Math.pow(10, length);
  const num = crypto.randomInt(0, max);
  return num.toString().padStart(length, '0');
}

export function hashOtp(otp: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto
    .createHmac('sha256', getRuntimeConfig().authSecret)
    .update(`${actualSalt}:${otp}`)
    .digest('hex');
  return { hash, salt: actualSalt };
}

export function verifyOtpHash(otp: string, salt: string, expectedHash: string): boolean {
  const { hash } = hashOtp(otp, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto
    .createHmac('sha256', getRuntimeConfig().authSecret)
    .update(token)
    .digest('hex');
}

export function signServiceHeader(serviceName: string, correlationId: string, organizationId: string): string {
  const payload = `${serviceName}:${correlationId}:${organizationId}`;
  return crypto
    .createHmac('sha256', getRuntimeConfig().internalServiceSecret)
    .update(payload)
    .digest('hex');
}

export function verifyServiceHeader(
  serviceName: string,
  correlationId: string,
  organizationId: string,
  signature: string,
): boolean {
  const expected = signServiceHeader(serviceName, correlationId, organizationId);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// RFC 6238 TOTP implementation (Base32 secret + 30s window)
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function generateTotpSecret(bytes = 20): string {
  const buf = crypto.randomBytes(bytes);
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(encoded: string): Buffer {
  const cleaned = encoded.replace(/=+$/, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function computeTotpCode(secret: string, timeStepOffset = 0): string {
  const key = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30) + timeStepOffset;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (binary % 1_000_000).toString().padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string): boolean {
  const trimmed = code.trim();
  if (!/^\d{6}$/.test(trimmed)) return false;
  for (const offset of [-1, 0, 1]) {
    const expected = computeTotpCode(secret, offset);
    if (crypto.timingSafeEqual(Buffer.from(trimmed), Buffer.from(expected))) {
      return true;
    }
  }
  return false;
}

export function buildTotpUri(email: string, secret: string, issuer = 'TalentGrid'): string {
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export function generateLiveKitJwt(params: {
  apiKey: string;
  apiSecret: string;
  roomName: string;
  participantIdentity: string;
  participantName: string;
  canPublish: boolean;
  canSubscribe: boolean;
  ttlSeconds?: number;
}): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: params.apiKey,
      sub: params.participantIdentity,
      name: params.participantName,
      nbf: now,
      exp: now + (params.ttlSeconds ?? 7200),
      jti: crypto.randomUUID(),
      video: {
        roomJoin: true,
        room: params.roomName,
        canPublish: params.canPublish,
        canSubscribe: params.canSubscribe,
        canPublishData: true,
      },
    }),
  ).toString('base64url');

  const signature = crypto
    .createHmac('sha256', params.apiSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');

  return `${header}.${payload}.${signature}`;
}

export function hasPermission(userPermissions: PermissionCode[], required: PermissionCode): boolean {
  return userPermissions.includes(required) || userPermissions.includes('platform:manage');
}

export function hasAnyPermission(userPermissions: PermissionCode[], required: PermissionCode[]): boolean {
  return required.some((perm) => hasPermission(userPermissions, perm));
}

export function assertTenantScope(
  actorOrganizationId: string,
  resourceOrganizationId: string,
  isSuperAdmin: boolean,
): boolean {
  if (isSuperAdmin) return true;
  return actorOrganizationId === resourceOrganizationId;
}

const SENSITIVE_KEYS = new Set([
  'otp',
  'otpcode',
  'password',
  'token',
  'sessiontoken',
  'secret',
  'authorization',
  'cookie',
  'apikey',
  'totpsecret',
]);

export function redactSensitiveFields<T>(input: T): T {
  if (input === null || input === undefined) return input;
  if (Array.isArray(input)) {
    return input.map((item) => redactSensitiveFields(item)) as unknown as T;
  }
  if (typeof input === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(input as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactSensitiveFields(v);
      }
    }
    return out as T;
  }
  return input;
}
