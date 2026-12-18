import bcrypt from 'bcryptjs';
import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';

/**
 * Bcrypt work factor 12 (2^12 = 4096 rounds).
 * Keep this aligned with the approved minimum password-hashing work factor.
 */
export const BCRYPT_COST = 12;

const KEY_LENGTH = 64;

function deriveScryptKey(
  password: string,
  salt: Buffer,
  length: number,
  options: { N: number; r: number; p: number; maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, length, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export function isLegacyScryptHash(encoded: string | null | undefined): boolean {
  return typeof encoded === 'string' && encoded.startsWith('scrypt$');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

async function verifyLegacyScrypt(password: string, encoded: string): Promise<boolean> {
  const [algorithm, cost, blockSize, parallelization, saltText, keyText, extra] =
    encoded.split('$');
  if (
    algorithm !== 'scrypt' ||
    !cost ||
    !blockSize ||
    !parallelization ||
    !saltText ||
    !keyText ||
    extra !== undefined
  ) {
    return false;
  }

  const n = Number(cost);
  const r = Number(blockSize);
  const p = Number(parallelization);
  if (
    !Number.isSafeInteger(n) ||
    n < 16384 ||
    n > 131072 ||
    !Number.isSafeInteger(r) ||
    r < 1 ||
    r > 16 ||
    !Number.isSafeInteger(p) ||
    p < 1 ||
    p > 4
  ) {
    return false;
  }

  try {
    const salt = Buffer.from(saltText, 'base64url');
    const expected = Buffer.from(keyText, 'base64url');
    if (salt.length < 16 || expected.length !== KEY_LENGTH) return false;
    const actual = await deriveScryptKey(password, salt, expected.length, {
      N: n,
      r,
      p,
      maxmem: 128 * 1024 * 1024,
    });
    return timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  if (!encoded) return false;

  if (isLegacyScryptHash(encoded)) {
    return verifyLegacyScrypt(password, encoded);
  }

  if (!/^\$2[aby]\$\d{2}\$.{53}$/.test(encoded)) {
    return false;
  }

  try {
    return await bcrypt.compare(password, encoded);
  } catch {
    return false;
  }
}

export function createSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
