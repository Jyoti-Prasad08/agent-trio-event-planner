export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 15;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_TRACKED_KEYS = 5_000;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  maxEntries?: number;
}

export interface SlidingWindowRateLimiter {
  check(key: string, nowMs?: number): RateLimitResult;
  reset(): void;
}

/**
 * Creates an in-memory sliding-window per-IP rate limiter.
 *
 * Limitation: This limiter stores request timestamps in per-process memory.
 * In serverless or multi-instance deployments, cold starts reset the window
 * and traffic split across instances is not coordinated. For distributed
 * production enforcement, pair or replace this with a shared store (e.g. Redis)
 * or edge gateway rate limiting.
 */
export function createRateLimiter(
  options?: RateLimiterOptions
): SlidingWindowRateLimiter {
  const maxRequests = Math.max(
    1,
    options?.maxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS
  );
  const windowMs = Math.max(
    1_000,
    options?.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS
  );
  const maxEntries = Math.max(
    100,
    options?.maxEntries ?? DEFAULT_MAX_TRACKED_KEYS
  );

  const buckets = new Map<string, number[]>();

  function pruneStaleEntries(cutoffMs: number): void {
    for (const [entryKey, timestamps] of buckets.entries()) {
      const fresh = timestamps.filter((ts) => ts > cutoffMs);
      if (fresh.length === 0) {
        buckets.delete(entryKey);
      } else {
        buckets.set(entryKey, fresh);
      }
    }
    // Evict oldest keys if map still exceeds capacity
    while (buckets.size > maxEntries) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      buckets.delete(oldestKey);
    }
  }

  return {
    check(key: string, nowMs: number = Date.now()): RateLimitResult {
      const normalizedKey = key.trim().length > 0 ? key.trim() : "unknown";
      const cutoffMs = nowMs - windowMs;

      if (buckets.size >= maxEntries && !buckets.has(normalizedKey)) {
        pruneStaleEntries(cutoffMs);
      }

      const existing = buckets.get(normalizedKey) ?? [];
      const active = existing.filter((ts) => ts > cutoffMs);

      if (active.length >= maxRequests) {
        const oldestActive = active[0] ?? nowMs;
        const retryAfterMs = Math.max(1, oldestActive + windowMs - nowMs);
        const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
        buckets.set(normalizedKey, active);
        return {
          allowed: false,
          limit: maxRequests,
          remaining: 0,
          retryAfterSeconds,
        };
      }

      active.push(nowMs);
      buckets.set(normalizedKey, active);

      return {
        allowed: true,
        limit: maxRequests,
        remaining: Math.max(0, maxRequests - active.length),
        retryAfterSeconds: 0,
      };
    },

    reset(): void {
      buckets.clear();
    },
  };
}

export const defaultPlanRateLimiter: SlidingWindowRateLimiter =
  createRateLimiter();

/**
 * Checks the default shared sliding-window rate limiter (15 req/min per IP).
 * See `createRateLimiter` for serverless cold-start/multi-instance limitations.
 */
export function checkRateLimit(
  ip: string,
  nowMs?: number
): RateLimitResult {
  return defaultPlanRateLimiter.check(ip, nowMs);
}

/**
 * Resets the default shared rate limiter state (primarily for tests).
 */
export function resetRateLimiter(): void {
  defaultPlanRateLimiter.reset();
}

/**
 * Extracts the best-effort client IP address from standard proxy headers.
 */
export function extractClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first && first.length > 0) {
      return first;
    }
  }

  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp && realIp.length > 0) {
    return realIp;
  }

  const cfIp = request.headers.get("cf-connecting-ip")?.trim();
  if (cfIp && cfIp.length > 0) {
    return cfIp;
  }

  return "unknown";
}
