import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { env } from '../../config/env.js';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const TOTP_PERIOD_SECONDS = 30;
export const TOTP_DIGITS = 6;
export const TOTP_SKEW_STEPS = 1;
export const BACKUP_CODE_COUNT = 10;

export interface EncryptedBlob {
  keyVersion: string;
  ciphertext: string;
  iv: string;
  authTag: string;
}

function deriveKeyMaterial(raw: string): Buffer {
  return createHmac('sha256', 'schoovanta-key-derivation').update(raw).digest();
}

export function getEncryptionKeyRing(
  envVarName: 'TOTP_ENCRYPTION_KEYS_JSON' | 'OUTBOX_ENCRYPTION_KEYS_JSON',
): { activeVersion: string; keys: Record<string, Buffer> } {
  const rawJson = process.env[envVarName];
  if (rawJson) {
    const parsed = JSON.parse(rawJson) as {
      activeVersion?: string;
      keys?: Record<string, string>;
    };
    if (!parsed.activeVersion || !parsed.keys || !parsed.keys[parsed.activeVersion]) {
      throw new Error(`${envVarName} must define activeVersion and matching keys.`);
    }
    const keys: Record<string, Buffer> = {};
    for (const [version, secret] of Object.entries(parsed.keys)) {
      keys[version] = deriveKeyMaterial(secret);
    }
    return { activeVersion: parsed.activeVersion, keys };
  }

  if (env.NODE_ENV === 'production') {
    throw new Error(`${envVarName} is required when NODE_ENV=production.`);
  }

  const fallbackSeed = env.AUTH_JWT_SECRET ?? `local-dev-${envVarName}-not-for-production`;
  return {
    activeVersion: 'v1',
    keys: { v1: deriveKeyMaterial(`${envVarName}:${fallbackSeed}`) },
  };
}

export function encryptWithKeyRing(
  plaintext: string,
  aad: string,
  envVarName: 'TOTP_ENCRYPTION_KEYS_JSON' | 'OUTBOX_ENCRYPTION_KEYS_JSON',
): EncryptedBlob {
  const { activeVersion, keys } = getEncryptionKeyRing(envVarName);
  const key = keys[activeVersion]!;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(`${aad}:${activeVersion}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    keyVersion: activeVersion,
    ciphertext: encrypted.toString('base64'),
    iv: iv.toString('base64'),
    authTag: authTag.toString('base64'),
  };
}

export function decryptWithKeyRing(
  blob: EncryptedBlob,
  aad: string,
  envVarName: 'TOTP_ENCRYPTION_KEYS_JSON' | 'OUTBOX_ENCRYPTION_KEYS_JSON',
): string {
  const { keys } = getEncryptionKeyRing(envVarName);
  const key = keys[blob.keyVersion];
  if (!key) {
    throw new Error(`Unknown encryption key version: ${blob.keyVersion}`);
  }
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
  decipher.setAAD(Buffer.from(`${aad}:${blob.keyVersion}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(blob.authTag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(blob.ciphertext, 'base64')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function encodeBase32(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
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

export function decodeBase32(input: string): Buffer {
  const normalized = input.replace(/=+$/g, '').toUpperCase().replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of normalized) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) throw new Error('Invalid Base32 character.');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(): string {
  return encodeBase32(randomBytes(20));
}

export function computeTotpAtStep(secretBase32: string, step: number): string {
  const key = decodeBase32(secretBase32);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', key).update(counter).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  const code = binary % 10 ** TOTP_DIGITS;
  return String(code).padStart(TOTP_DIGITS, '0');
}

export function verifyTotpCode(
  secretBase32: string,
  code: string,
  nowMs = Date.now(),
): { valid: true; matchedStep: number } | { valid: false } {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) return { valid: false };
  const currentStep = Math.floor(nowMs / 1000 / TOTP_PERIOD_SECONDS);
  const submittedBuf = Buffer.from(normalized, 'utf8');

  for (let delta = -TOTP_SKEW_STEPS; delta <= TOTP_SKEW_STEPS; delta += 1) {
    const candidateStep = currentStep + delta;
    if (candidateStep < 0) continue;
    const expected = computeTotpAtStep(secretBase32, candidateStep);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (timingSafeEqual(submittedBuf, expectedBuf)) {
      return { valid: true, matchedStep: candidateStep };
    }
  }
  return { valid: false };
}

export function buildTotpOtpauthUri(email: string, secretBase32: string): string {
  const issuer = encodeURIComponent('Schoovanta');
  const label = encodeURIComponent(`Schoovanta:${email}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${issuer}&algorithm=SHA1&digits=${TOTP_DIGITS}&period=${TOTP_PERIOD_SECONDS}`;
}

export function generateBackupCodes(count = BACKUP_CODE_COUNT): string[] {
  const codes = new Set<string>();
  while (codes.size < count) {
    const bytes = randomBytes(10);
    let raw = '';
    for (let i = 0; i < 10; i += 1) {
      raw += CROCKFORD_ALPHABET[bytes[i]! % 32];
    }
    codes.add(`${raw.slice(0, 5)}-${raw.slice(5, 10)}`);
  }
  return [...codes];
}

export function hashBackupCode(code: string): string {
  const normalized = code.trim().toUpperCase().replace(/-/g, '');
  const pepper = env.AUTH_JWT_SECRET ?? 'local-dev-backup-code-pepper';
  return createHmac('sha256', pepper).update(normalized).digest('hex');
}
