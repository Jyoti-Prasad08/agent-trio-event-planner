import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCspHeader, generateCspNonce } from "../../src/lib/security/headers";
import { validateSameOrigin } from "../../src/lib/security/origin";
import {
  defaultPlanRateLimiter,
  extractClientIp,
  resetRateLimiter,
} from "../../src/lib/security/rateLimit";
import { redactSecrets } from "../../src/lib/security/redact";
import { DeadlineExceededError, withDeadline } from "../../src/lib/server/deadline";
import { createPlanCache } from "../../src/lib/server/planCache";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";

describe("Security & server utilities coverage", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetRateLimiter();
  });

  it("redacts secrets across Error, object, circular object, primitive, and empty inputs", () => {
    expect(redactSecrets(null)).toBe("");
    expect(redactSecrets(undefined)).toBe("");
    expect(redactSecrets(123)).toBe("123");
    expect(redactSecrets(true)).toBe("true");
    expect(redactSecrets(Symbol("s"))).toBe("[unknown value]");

    const emptyErr = new TypeError("");
    expect(redactSecrets(emptyErr)).toBe("TypeError");

    const prefixedErr = new TypeError("TypeError: key=AIza1234567890abcdef");
    expect(redactSecrets(prefixedErr)).not.toContain("AIza1234567890abcdef");

    expect(redactSecrets({ message: "Bearer secret_token_value" })).toBe("Bearer [REDACTED_TOKEN]");
    expect(redactSecrets({ detail: "https://x.test/?api_key=AIza123456789" })).toContain(
      "[REDACTED]"
    );

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(redactSecrets(circular)).toBe("[unserializable object]");
  });

  it("covers rateLimiter stale pruning and LRU eviction at maxEntries=5000", () => {
    resetRateLimiter();
    const nowMs = 10_000;
    for (let i = 0; i < 5_002; i += 1) {
      defaultPlanRateLimiter.check(`ip-${String(i)}`, nowMs);
    }
    // Stale keys pruned after windowMs (60s), and fresh keys evicted at cap
    expect(defaultPlanRateLimiter.check("   ", nowMs).allowed).toBe(true);
    expect(defaultPlanRateLimiter.check("ip-fresh", nowMs + 120_000).allowed).toBe(true);

    expect(
      extractClientIp(
        new Request("http://localhost:3000/api/plan", { headers: { "x-forwarded-for": " , " } })
      )
    ).toBe("unknown");
  });

  it("covers validateSameOrigin x-forwarded-host, ALLOWED_ORIGIN, and scheme edge cases", () => {
    vi.stubEnv("ALLOWED_ORIGIN", "https://trusted.example.com");
    const allowedReq = new Request("https://internal.example:3000/api/plan", {
      headers: { Origin: "https://trusted.example.com", Host: "internal.example:3000" },
    });
    expect(validateSameOrigin(allowedReq).ok).toBe(true);

    const forwardedReq = new Request("https://internal.example:3000/api/plan", {
      headers: { Origin: "https://proxy.example.com", "x-forwarded-host": "proxy.example.com" },
    });
    expect(validateSameOrigin(forwardedReq).ok).toBe(true);

    const ftpReq = new Request("https://localhost:3000/api/plan", {
      headers: { Origin: "ftp://localhost:3000", Host: "localhost:3000" },
    });
    expect(validateSameOrigin(ftpReq).ok).toBe(false);
  });

  it("covers dev CSP header and nonce generation", () => {
    const nonce = generateCspNonce();
    expect(nonce.length).toBeGreaterThan(10);
    const devCsp = buildCspHeader(nonce, false);
    expect(devCsp).toContain("'unsafe-eval'");
    expect(devCsp).toContain("style-src 'self' 'unsafe-inline'");
  });

  it("covers withDeadline 2-arg, pre-aborted parentSignal, mid-flight parent abort, and missing callback", async () => {
    const val = await withDeadline(200, () => Promise.resolve("fast"));
    expect(val).toBe("fast");

    const preAborted = new AbortController();
    preAborted.abort(new Error("parent aborted"));
    await expect(
      withDeadline(200, preAborted.signal, () => Promise.resolve("never"))
    ).rejects.toBeInstanceOf(DeadlineExceededError);

    const midController = new AbortController();
    setTimeout(() => {
      midController.abort(new Error("mid abort"));
    }, 15);
    await expect(
      withDeadline(500, midController.signal, (sig) => {
        return new Promise((_resolve, reject) => {
          sig.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted via parent"));
            },
            {
              once: true,
            }
          );
        });
      })
    ).rejects.toThrow("aborted via parent");

    await expect(
      withDeadline(100, undefined as unknown as (signal: AbortSignal) => Promise<unknown>)
    ).rejects.toThrow(TypeError);
  });

  it("covers planCache overwrite of existing key", () => {
    const input = {
      eventType: "Workshop",
      eventDate: "2026-12-23",
      budget: 25000,
      guestCount: 40,
      venueType: "indoor" as const,
      notes: "",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, "2026-12-09");
    const sample = {
      input,
      archetype: "workshop" as const,
      today: "2026-12-09",
      mode: "trio" as const,
      taskGraph,
      plan,
      violations: [],
      unresolved: [],
      roundTraces: [],
      converged: true,
      totalDurationMs: 1,
    };
    const cache = createPlanCache({ maxEntries: 2, ttlMs: 60_000 });
    cache.set("k1", { result: sample, events: [] });
    expect(cache.get("k1")?.result.totalDurationMs).toBe(1);
    cache.set("k1", { result: { ...sample, totalDurationMs: 99 }, events: [] });
    expect(cache.get("k1")?.result.totalDurationMs).toBe(99);
    cache.clear();
    expect(cache.size()).toBe(0);
  });
});
