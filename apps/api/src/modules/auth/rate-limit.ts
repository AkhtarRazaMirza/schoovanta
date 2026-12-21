import type { NextFunction, Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { db } from '../../config/db.js';
import { accountLockouts } from '../../db/schema.js';
import { sendError } from '../../http/responses.js';

type RateLimitOptions = {
  windowMs?: number;
  maxPerIp?: number;
  maxPerIpAndEmail?: number;
  trustedClientIpHeader?: string;
  scope?: string;
  store?: AccountLockoutStore;
  now?: () => number;
};

export const ACCOUNT_FAILURE_WINDOW_MS = 5 * 60 * 1000;
export const ACCOUNT_MAX_FAILED_ATTEMPTS = 20;
export const ACCOUNT_COOLDOWN_MS = 60 * 60 * 1000;

export const AUTH_RATE_LIMITS = {
  // Approved by DEC-041 (enforced per trusted client IP):
  login: { windowMs: 15 * 60 * 1000, maxPerIp: 10 },
  passwordResetRequest: { windowMs: 60 * 60 * 1000, maxPerIp: 5 },
  invitationAcceptance: { windowMs: 15 * 60 * 1000, maxPerIp: 10 },
  // Safe engineering defaults (not separately specified in DEC-041):
  passwordResetConfirm: { windowMs: 15 * 60 * 1000, maxPerIp: 10 },
  passwordChange: { windowMs: 15 * 60 * 1000, maxPerIp: 10 },
} as const;

// The longest configured request window is one hour. Keep inactive shared
// counters for at least that long so cleanup cannot erase a live hourly bucket.
export const MAX_AUTH_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export function buildAccountLockoutKey(
  institutionSlug: string,
  userId: string | undefined,
  identifier: { type: string; value: string },
): string {
  const school = institutionSlug.trim().toLowerCase();
  const subject = userId
    ? 'user:' + userId
    : 'identifier:' + identifier.type + ':' + identifier.value.trim().toLowerCase();
  return createHash('sha256')
    .update(school + '\0' + subject)
    .digest('hex');
}

export interface AccountLockoutRecord {
  failedCount: number;
  windowStartedAt: number;
  lockedUntil: number | null;
}

export interface AccountLockoutStore {
  get(accountKey: string): Promise<AccountLockoutRecord | undefined>;
  recordFailure(
    accountKey: string,
    timestampMs: number,
    windowMs: number,
    maxAttempts: number,
    cooldownMs: number,
  ): Promise<AccountLockoutRecord>;
  reset(accountKey: string): Promise<void>;
}

export function createInMemoryAccountLockoutStore(): AccountLockoutStore {
  const records = new Map<string, AccountLockoutRecord>();

  return {
    async get(accountKey) {
      return records.get(accountKey);
    },

    async recordFailure(accountKey, timestampMs, windowMs, maxAttempts, cooldownMs) {
      const existing = records.get(accountKey);
      if (existing?.lockedUntil && existing.lockedUntil > timestampMs) {
        return existing;
      }

      const windowExpired = !existing || timestampMs - existing.windowStartedAt >= windowMs;
      const nextCount = windowExpired ? 1 : existing.failedCount + 1;
      const nextWindowStart = windowExpired ? timestampMs : existing.windowStartedAt;
      const lockedUntil = nextCount >= maxAttempts ? timestampMs + cooldownMs : null;

      const updated: AccountLockoutRecord = {
        failedCount: nextCount,
        windowStartedAt: nextWindowStart,
        lockedUntil,
      };
      records.set(accountKey, updated);
      return updated;
    },

    async reset(accountKey) {
      records.delete(accountKey);
    },
  };
}

export function createPostgresAccountLockoutStore(): AccountLockoutStore {
  return {
    async get(accountKey) {
      const [row] = await db
        .select({
          failedCount: accountLockouts.failedCount,
          windowStartedAt: accountLockouts.windowStartedAt,
          lockedUntil: accountLockouts.lockedUntil,
        })
        .from(accountLockouts)
        .where(eq(accountLockouts.accountKey, accountKey))
        .limit(1);
      if (!row) return undefined;
      return {
        failedCount: row.failedCount,
        windowStartedAt: row.windowStartedAt.getTime(),
        lockedUntil: row.lockedUntil ? row.lockedUntil.getTime() : null,
      };
    },

    async recordFailure(accountKey, timestampMs, windowMs, maxAttempts, cooldownMs) {
      const nowDate = new Date(timestampMs);
      const windowCutoff = new Date(timestampMs - windowMs);
      const cooldownUntil = new Date(timestampMs + cooldownMs);

      const [row] = await db
        .insert(accountLockouts)
        .values({
          accountKey,
          failedCount: 1,
          windowStartedAt: nowDate,
          lockedUntil: maxAttempts <= 1 ? cooldownUntil : null,
          updatedAt: nowDate,
        })
        .onConflictDoUpdate({
          target: accountLockouts.accountKey,
          set: {
            failedCount: sql`CASE
              WHEN ${accountLockouts.lockedUntil} IS NOT NULL AND ${accountLockouts.lockedUntil} > ${nowDate}
                THEN ${accountLockouts.failedCount}
              WHEN ${accountLockouts.windowStartedAt} <= ${windowCutoff}
                THEN 1
              ELSE ${accountLockouts.failedCount} + 1
            END`,
            windowStartedAt: sql`CASE
              WHEN ${accountLockouts.lockedUntil} IS NOT NULL AND ${accountLockouts.lockedUntil} > ${nowDate}
                THEN ${accountLockouts.windowStartedAt}
              WHEN ${accountLockouts.windowStartedAt} <= ${windowCutoff}
                THEN ${nowDate}
              ELSE ${accountLockouts.windowStartedAt}
            END`,
            lockedUntil: sql`CASE
              WHEN ${accountLockouts.lockedUntil} IS NOT NULL AND ${accountLockouts.lockedUntil} > ${nowDate}
                THEN ${accountLockouts.lockedUntil}
              WHEN (CASE
                WHEN ${accountLockouts.windowStartedAt} <= ${windowCutoff} THEN 1
                ELSE ${accountLockouts.failedCount} + 1
              END) >= ${maxAttempts}
                THEN ${cooldownUntil}
              ELSE NULL
            END`,
            updatedAt: nowDate,
          },
        })
        .returning({
          failedCount: accountLockouts.failedCount,
          windowStartedAt: accountLockouts.windowStartedAt,
          lockedUntil: accountLockouts.lockedUntil,
        });

      return {
        failedCount: row.failedCount,
        windowStartedAt: row.windowStartedAt.getTime(),
        lockedUntil: row.lockedUntil ? row.lockedUntil.getTime() : null,
      };
    },

    async reset(accountKey) {
      await db.delete(accountLockouts).where(eq(accountLockouts.accountKey, accountKey));
    },
  };
}

export async function cleanupExpiredAccountLockouts(
  nowMs = Date.now(),
  windowMs = MAX_AUTH_RATE_LIMIT_WINDOW_MS,
): Promise<void> {
  const nowDate = new Date(nowMs);
  const windowCutoff = new Date(nowMs - windowMs);
  await db.delete(accountLockouts).where(
    sql`(${accountLockouts.lockedUntil} IS NOT NULL AND ${accountLockouts.lockedUntil} <= ${nowDate})
        OR (${accountLockouts.lockedUntil} IS NULL AND ${accountLockouts.windowStartedAt} <= ${windowCutoff})`,
  );
}

export function createAccountLockoutManager(
  options: {
    store?: AccountLockoutStore;
    windowMs?: number;
    maxAttempts?: number;
    cooldownMs?: number;
    now?: () => number;
  } = {},
) {
  const store = options.store ?? createInMemoryAccountLockoutStore();
  const windowMs = options.windowMs ?? ACCOUNT_FAILURE_WINDOW_MS;
  const maxAttempts = options.maxAttempts ?? ACCOUNT_MAX_FAILED_ATTEMPTS;
  const cooldownMs = options.cooldownMs ?? ACCOUNT_COOLDOWN_MS;
  const now = options.now ?? Date.now;

  function normalizeAccountKey(identifier: string): string {
    return identifier.trim().toLowerCase();
  }

  return {
    async checkLocked(identifier: string): Promise<{ locked: boolean; retryAfterSeconds: number }> {
      const key = normalizeAccountKey(identifier);
      const timestamp = now();
      const record = await store.get(key);
      if (!record?.lockedUntil || record.lockedUntil <= timestamp) {
        return { locked: false, retryAfterSeconds: 0 };
      }
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((record.lockedUntil - timestamp) / 1000)),
      };
    },

    async recordFailure(identifier: string): Promise<AccountLockoutRecord> {
      const key = normalizeAccountKey(identifier);
      return store.recordFailure(key, now(), windowMs, maxAttempts, cooldownMs);
    },

    async reset(identifier: string): Promise<void> {
      const key = normalizeAccountKey(identifier);
      await store.reset(key);
    },
  };
}

export function createLoginRateLimiter(options: RateLimitOptions = {}) {
  const windowMs = options.windowMs ?? 5 * 60 * 1000;
  const maxPerIp = options.maxPerIp ?? 100;
  const maxPerIpAndEmail = options.maxPerIpAndEmail;
  const now = options.now ?? Date.now;
  const store = options.store ?? createInMemoryAccountLockoutStore();

  function getKeyParts(request: Request) {
    const forwardedClientIp = options.trustedClientIpHeader
      ? request.get(options.trustedClientIpHeader)?.trim()
      : undefined;
    const ip =
      forwardedClientIp && isIP(forwardedClientIp) !== 0
        ? forwardedClientIp
        : (request.socket.remoteAddress ?? 'unknown');
    const rawIdentifier =
      typeof request.body?.identifier === 'string'
        ? request.body.identifier
        : typeof request.body?.email === 'string'
          ? request.body.email
          : typeof request.body?.token === 'string'
            ? request.body.token
            : '';
    const authenticatedUserId = (request as Request & { auth?: { user?: { id?: string } } }).auth
      ?.user?.id;
    const identifier =
      typeof request.body?.token === 'string'
        ? request.body.token.trim()
        : rawIdentifier.trim().toLowerCase() || authenticatedUserId || '';
    const hashKey = (value: string) => 'rl:' + createHash('sha256').update(value).digest('hex');
    return {
      ipKey: hashKey((options.scope ?? 'default') + ':ip:' + ip),
      identityKey: identifier
        ? hashKey((options.scope ?? 'default') + ':identity:' + ip + ':' + identifier)
        : undefined,
    };
  }

  const middleware = async (request: Request, response: Response, next: NextFunction) => {
    try {
      const timestamp = now();
      const { ipKey, identityKey } = getKeyParts(request);
      const limits = [
        { key: ipKey, max: maxPerIp },
        ...(identityKey && maxPerIpAndEmail !== undefined
          ? [{ key: identityKey, max: maxPerIpAndEmail }]
          : []),
      ];

      for (const limit of limits) {
        const existing = await store.get(limit.key);
        if (existing?.lockedUntil && existing.lockedUntil > timestamp) {
          response.setHeader(
            'Retry-After',
            String(Math.max(1, Math.ceil((existing.lockedUntil - timestamp) / 1000))),
          );
          sendError(response, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
          return;
        }
      }

      for (const limit of limits) {
        // The extra attempt is the first rejected request. The atomic upsert means
        // concurrent requests on separate API replicas cannot exceed the limit.
        const updated = await store.recordFailure(
          limit.key,
          timestamp,
          windowMs,
          limit.max + 1,
          windowMs,
        );
        if (updated.failedCount > limit.max) {
          const retryAt = updated.lockedUntil ?? timestamp + windowMs;
          response.setHeader(
            'Retry-After',
            String(Math.max(1, Math.ceil((retryAt - timestamp) / 1000))),
          );
          sendError(response, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
          return;
        }
      }

      next();
    } catch (error) {
      next(error);
    }
  };

  const reset = async (request: Request) => {
    const { identityKey } = getKeyParts(request);
    if (identityKey) await store.reset(identityKey);
  };

  return { middleware, reset };
}
