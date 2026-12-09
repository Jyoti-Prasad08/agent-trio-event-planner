export const DEFAULT_RATE_LIMIT_MAX_REQUESTS = 15;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_MAX_TRACKED_KEYS = 5_000;

interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}

interface RateLimiterOptions {
  maxRequests?: number;
  windowMs?: number;
  maxEntries?: number;
}

export interface SlidingWindowRateLimiter {
  check(key: string, nowMs?: number): RateLimitResult;
  reset(): void;
}

function pruneStaleEntries(
  buckets: Map<string, number[]>,
  cutoffMs: number,
  maxEntries: number
): void {
  for (const [entryKey, timestamps] of buckets.entries()) {
    const fresh = timestamps.filter((ts) => ts > cutoffMs);
    if (fresh.length === 0) {
      buckets.delete(entryKey);
    } else {
      buckets.set(entryKey, fresh);
    }
  }
  while (buckets.size > maxEntries) {
    const oldestKey = buckets.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    buckets.delete(oldestKey);
  }
}

function evaluateBucket(params: {
  buckets: Map<string, number[]>;
  key: string;
  nowMs: number;
  windowMs: number;
  maxRequests: number;
}): RateLimitResult {
  const { buckets, key, nowMs, windowMs, maxRequests } = params;
  const cutoffMs = nowMs - windowMs;
  const active = (buckets.get(key) ?? []).filter((ts) => ts > cutoffMs);

  if (active.length >= maxRequests) {
    const oldestActive = active[0] ?? nowMs;
    const retryAfterMs = Math.max(1, oldestActive + windowMs - nowMs);
    buckets.set(key, active);
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
    };
  }

  active.push(nowMs);
  buckets.set(key, active);
  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - active.length),
    retryAfterSeconds: 0,
  };
}

/**
 * Creates an in-memory sliding-window per-IP rate limiter.
 */
function createRateLimiter(options?: RateLimiterOptions): SlidingWindowRateLimiter {
  const maxRequests = Math.max(1, options?.maxRequests ?? DEFAULT_RATE_LIMIT_MAX_REQUESTS);
  const windowMs = Math.max(1_000, options?.windowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS);
  const maxEntries = Math.max(100, options?.maxEntries ?? DEFAULT_MAX_TRACKED_KEYS);
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, nowMs: number = Date.now()): RateLimitResult {
      const normalizedKey = key.trim().length > 0 ? key.trim() : "unknown";
      if (buckets.size >= maxEntries && !buckets.has(normalizedKey)) {
        pruneStaleEntries(buckets, nowMs - windowMs, maxEntries);
      }
      return evaluateBucket({ buckets, key: normalizedKey, nowMs, windowMs, maxRequests });
    },
    reset(): void {
      buckets.clear();
    },
  };
}

export const defaultPlanRateLimiter: SlidingWindowRateLimiter = createRateLimiter();

/**
 * Resets the default shared rate limiter state (primarily for tests).
 */
export function resetRateLimiter(): void {
  defaultPlanRateLimiter.reset();
}

/**
 * Extracts the client IP from the last proxy-appended hop in X-Forwarded-For,
 * falling back cleanly to X-Real-IP and then "unknown".
 */
export function extractClientIp(request: Request): string {
  const rawForwarded = request.headers.get("x-forwarded-for");
  if (rawForwarded !== null) {
    const hops = rawForwarded
      .split(",")
      .map((hop) => hop.trim())
      .filter((hop) => hop.length > 0);
    const lastHop = hops.at(-1);
    if (lastHop !== undefined) {
      return lastHop;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp !== undefined && realIp.length > 0) {
    return realIp;
  }
  return "unknown";
}
