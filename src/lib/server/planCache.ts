import { createHash } from "node:crypto";
import type { PlanStreamEvent } from "../agents/orchestratorHelpers";
import type { EventInput, PlanResult } from "../core/schemas";

const DEFAULT_PLAN_CACHE_MAX_ENTRIES = 200;
const DEFAULT_PLAN_CACHE_TTL_MS = 60 * 60 * 1000;

export interface CachedPlanEntry {
  readonly result: PlanResult;
  readonly events: readonly PlanStreamEvent[];
  readonly storedAtMs: number;
}

export interface PlanCacheOptions {
  readonly maxEntries?: number;
  readonly ttlMs?: number;
  readonly now?: () => number;
}

export interface PlanCache {
  get(key: string): CachedPlanEntry | undefined;
  set(key: string, entry: { result: PlanResult; events: readonly PlanStreamEvent[] }): void;
  clear(): void;
  size(): number;
}

/**
 * Computes a deterministic SHA-256 hex cache key from canonicalized event brief fields and today.
 */
export function buildPlanCacheKey(input: EventInput, today: string): string {
  const canonicalPayload = JSON.stringify({
    eventType: input.eventType.trim(),
    eventDate: input.eventDate.trim(),
    budget: input.budget,
    guestCount: input.guestCount,
    venueType: input.venueType,
    notes: (input.notes ?? "").trim(),
    today: today.trim(),
  });
  return createHash("sha256").update(canonicalPayload).digest("hex");
}

function cloneEntry(entry: CachedPlanEntry): CachedPlanEntry {
  return {
    result: structuredClone(entry.result),
    events: structuredClone(entry.events),
    storedAtMs: entry.storedAtMs,
  };
}

function evictOldestIfFull(store: Map<string, CachedPlanEntry>, maxEntries: number): void {
  while (store.size >= maxEntries) {
    const oldestKey = store.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    store.delete(oldestKey);
  }
}

function readCacheEntry(params: {
  store: Map<string, CachedPlanEntry>;
  key: string;
  ttlMs: number;
  nowMs: number;
}): CachedPlanEntry | undefined {
  const { store, key, ttlMs, nowMs } = params;
  const existing = store.get(key);
  if (existing === undefined) return undefined;
  if (nowMs - existing.storedAtMs >= ttlMs) {
    store.delete(key);
    return undefined;
  }
  store.delete(key);
  store.set(key, existing);
  return cloneEntry(existing);
}

function writeCacheEntry(params: {
  store: Map<string, CachedPlanEntry>;
  key: string;
  entry: { result: PlanResult; events: readonly PlanStreamEvent[] };
  maxEntries: number;
  nowMs: number;
}): void {
  const { store, key, entry, maxEntries, nowMs } = params;
  if (store.has(key)) {
    store.delete(key);
  } else {
    evictOldestIfFull(store, maxEntries);
  }
  store.set(key, {
    result: structuredClone(entry.result),
    events: structuredClone(entry.events),
    storedAtMs: nowMs,
  });
}

/**
 * Creates a bounded in-memory LRU plan cache with per-entry TTL expiration.
 */
export function createPlanCache(options?: PlanCacheOptions): PlanCache {
  const maxEntries = Math.max(1, options?.maxEntries ?? DEFAULT_PLAN_CACHE_MAX_ENTRIES);
  const ttlMs = Math.max(1, options?.ttlMs ?? DEFAULT_PLAN_CACHE_TTL_MS);
  const now = options?.now ?? Date.now;
  const store = new Map<string, CachedPlanEntry>();

  return {
    get: (key: string) => readCacheEntry({ store, key, ttlMs, nowMs: now() }),
    set: (key: string, entry) => {
      writeCacheEntry({ store, key, entry, maxEntries, nowMs: now() });
    },
    clear: (): void => {
      store.clear();
    },
    size: (): number => store.size,
  };
}

export const defaultPlanCache: PlanCache = createPlanCache();

/**
 * Clears the default shared server plan cache (primarily for tests).
 */
export function resetPlanCache(): void {
  defaultPlanCache.clear();
}
