import type { NextFunction, Request, Response } from 'express';
import { sendError } from '../../http/responses.js';

type Bucket = { count: number; resetAt: number };
type RateLimitOptions = {
  windowMs?: number;
  maxPerIp?: number;
  maxPerIpAndEmail?: number;
  now?: () => number;
};

export function createLoginRateLimiter(options: RateLimitOptions = {}) {
  const windowMs = options.windowMs ?? 15 * 60 * 1000;
  const maxPerIp = options.maxPerIp ?? 30;
  const maxPerIpAndEmail = options.maxPerIpAndEmail ?? 5;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, Bucket>();

  function getKeyParts(request: Request) {
    const ip = request.socket.remoteAddress ?? 'unknown';
    const email =
      typeof request.body?.email === 'string' ? request.body.email.trim().toLowerCase() : '';
    return { ipKey: `ip:${ip}`, identityKey: `identity:${ip}:${email}` };
  }

  function getActiveBucket(key: string, timestamp: number): Bucket | undefined {
    const bucket = buckets.get(key);
    if (!bucket) return undefined;
    if (bucket.resetAt <= timestamp) {
      buckets.delete(key);
      return undefined;
    }
    return bucket;
  }

  function increment(key: string, timestamp: number): Bucket {
    const current = getActiveBucket(key, timestamp);
    const next = current
      ? { count: current.count + 1, resetAt: current.resetAt }
      : { count: 1, resetAt: timestamp + windowMs };
    buckets.set(key, next);
    return next;
  }

  const middleware = (request: Request, response: Response, next: NextFunction) => {
    const timestamp = now();
    if (buckets.size > 5_000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= timestamp) buckets.delete(key);
      }
      while (buckets.size > 10_000) {
        const oldestKey = buckets.keys().next().value as string | undefined;
        if (!oldestKey) break;
        buckets.delete(oldestKey);
      }
    }
    const { ipKey, identityKey } = getKeyParts(request);
    const ipBucket = getActiveBucket(ipKey, timestamp);
    const identityBucket = getActiveBucket(identityKey, timestamp);
    const blockedBucket =
      ipBucket && ipBucket.count >= maxPerIp
        ? ipBucket
        : identityBucket && identityBucket.count >= maxPerIpAndEmail
          ? identityBucket
          : undefined;

    if (blockedBucket) {
      response.setHeader(
        'Retry-After',
        String(Math.max(1, Math.ceil((blockedBucket.resetAt - timestamp) / 1000))),
      );
      sendError(response, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Try again later.');
      return;
    }

    increment(ipKey, timestamp);
    if (identityKey.endsWith(':')) {
      next();
      return;
    }
    increment(identityKey, timestamp);
    next();
  };

  const reset = (request: Request) => {
    const { ipKey, identityKey } = getKeyParts(request);
    buckets.delete(identityKey);
    const ipBucket = buckets.get(ipKey);
    if (ipBucket && ipBucket.count > 0) {
      ipBucket.count -= 1;
      if (ipBucket.count === 0) buckets.delete(ipKey);
    }
  };

  return { middleware, reset };
}
