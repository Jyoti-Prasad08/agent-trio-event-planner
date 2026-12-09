import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import { type EventInput, type PlanResult, PlanResultSchema } from "../../src/lib/core/schemas";
import { verifyPlan } from "../../src/lib/core/verifier";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../../src/lib/llm/types";
import { resetRateLimiter } from "../../src/lib/security/rateLimit";
import { resetServerContainer } from "../../src/lib/server/container";
import { buildPlanCacheKey, createPlanCache, resetPlanCache } from "../../src/lib/server/planCache";

const { mockClientRef } = vi.hoisted(() => ({
  mockClientRef: {
    current: null as LlmClient | null,
  },
}));

vi.mock("../../src/lib/llm/gemini", () => ({
  createGeminiClient: (): LlmClient => {
    if (!mockClientRef.current) {
      throw new Error("Mock LLM client not configured");
    }
    return mockClientRef.current;
  },
}));

import { POST } from "../../src/app/api/plan/route";

const TODAY = "2026-12-09";

function futureIsoDate(daysAhead: number): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function makeSampleResult(inputOverrides: Partial<EventInput> = {}): PlanResult {
  const input: EventInput = {
    eventType: "Tech Workshop",
    eventDate: futureIsoDate(12),
    budget: 40000,
    guestCount: 60,
    venueType: "indoor",
    notes: "Projector and vegetarian tea",
    ...inputOverrides,
  };
  const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
  const violations = verifyPlan(input, plan, taskGraph, TODAY);
  return {
    input,
    archetype: "workshop",
    today: TODAY,
    mode: "trio",
    taskGraph,
    plan,
    violations,
    unresolved: violations.filter((v) => v.severity === "blocking"),
    roundTraces: [
      {
        round: 1,
        startedAt: "2026-12-09T09:00:00.000Z",
        durationMs: 120,
        deterministicViolationCount: 0,
        llmFindingCount: 0,
        firewallDroppedCount: 0,
        blockingCount: 0,
        warningCount: 0,
        rejectedStepIds: [],
        reworkedStepIds: [],
        fallbackUsed: false,
      },
    ],
    converged: true,
    totalDurationMs: 120,
  };
}

function createHealthyMockClient(onCall: () => void, eventDate: string): LlmClient {
  return {
    generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
      onCall();
      const ok = <D>(data: D): LlmCallResult<D> => ({
        ok: true,
        data,
        modelUsed: "mock-gemini",
        attempts: 1,
        latencyMs: 2,
      });

      if (params.systemInstruction?.includes("You are Mastermind")) {
        return Promise.resolve(
          ok({
            steps: [
              {
                id: "s1",
                title: "Budget",
                assignedTo: "workhorse",
                deliverable: "budget",
                dependsOn: [],
                priority: "critical",
                constraints: ["Cap 30000"],
              },
              {
                id: "s2",
                title: "Schedule",
                assignedTo: "workhorse",
                deliverable: "schedule",
                dependsOn: [],
                priority: "high",
                constraints: ["Setup block"],
              },
              {
                id: "s3",
                title: "Checklist",
                assignedTo: "workhorse",
                deliverable: "checklist",
                dependsOn: ["s1", "s2"],
                priority: "high",
                constraints: ["First aid and AV"],
              },
              {
                id: "s4",
                title: "Audit",
                assignedTo: "devils_advocate",
                deliverable: "audit",
                dependsOn: ["s1", "s2", "s3"],
                priority: "critical",
                constraints: ["Verify"],
              },
            ],
          } as T)
        );
      }

      if (params.systemInstruction?.includes("You are Workhorse")) {
        const { plan } = generateFallbackPlan(
          {
            eventType: "Tech Workshop",
            eventDate,
            budget: 30000,
            guestCount: 50,
            venueType: "indoor",
            notes: "",
          },
          TODAY
        );
        if (params.prompt.includes('"stepId": "s1"')) {
          return Promise.resolve(ok({ stepResults: [{ stepId: "s1", budget: plan.budget }] } as T));
        }
        if (params.prompt.includes('"stepId": "s2"')) {
          return Promise.resolve(
            ok({ stepResults: [{ stepId: "s2", schedule: plan.schedule }] } as T)
          );
        }
        return Promise.resolve(
          ok({ stepResults: [{ stepId: "s3", checklist: plan.checklist }] } as T)
        );
      }

      return Promise.resolve(ok({ verdict: "approve", findings: [] } as T));
    },
  };
}

describe("planCache unit tests", () => {
  it("produces deterministic SHA-256 keys from canonicalized inputs", () => {
    const base: EventInput = {
      eventType: "  Tech Workshop ",
      eventDate: "2026-12-20",
      budget: 30000,
      guestCount: 50,
      venueType: "indoor",
      notes: "",
    };
    const equiv: EventInput = {
      eventType: "Tech Workshop",
      eventDate: "2026-12-20",
      budget: 30000,
      guestCount: 50,
      venueType: "indoor",
      notes: undefined,
    };
    const differentBudget: EventInput = { ...equiv, budget: 35000 };

    const k1 = buildPlanCacheKey(base, TODAY);
    const k2 = buildPlanCacheKey(equiv, TODAY);
    const k3 = buildPlanCacheKey(differentBudget, TODAY);
    const k4 = buildPlanCacheKey(equiv, "2026-12-10");

    expect(k1).toMatch(/^[a-f0-9]{64}$/);
    expect(k1).toBe(k2);
    expect(k1).not.toBe(k3);
    expect(k1).not.toBe(k4);
  });

  it("evicts the least-recently-used entry when max capacity is reached", () => {
    const cache = createPlanCache({ maxEntries: 2, ttlMs: 60_000 });
    const r1 = makeSampleResult({ budget: 20000 });
    const r2 = makeSampleResult({ budget: 30000 });
    const r3 = makeSampleResult({ budget: 40000 });

    cache.set("k1", { result: r1, events: [] });
    cache.set("k2", { result: r2, events: [] });
    // Access k1 so k2 becomes the LRU entry
    expect(cache.get("k1")?.result.input.budget).toBe(20000);

    cache.set("k3", { result: r3, events: [] });
    expect(cache.size()).toBe(2);
    expect(cache.get("k2")).toBeUndefined();
    expect(cache.get("k1")?.result.input.budget).toBe(20000);
    expect(cache.get("k3")?.result.input.budget).toBe(40000);
  });

  it("expires entries once TTL elapses", () => {
    let nowMs = 1_000_000;
    const cache = createPlanCache({ maxEntries: 10, ttlMs: 3_600_000, now: () => nowMs });
    cache.set("k1", { result: makeSampleResult(), events: [] });

    nowMs += 3_599_999;
    expect(cache.get("k1")).toBeDefined();

    nowMs += 1;
    expect(cache.get("k1")).toBeUndefined();
    expect(cache.size()).toBe(0);
  });
});

describe("POST /api/plan cache integration", () => {
  beforeEach(() => {
    resetServerContainer();
    resetRateLimiter();
    resetPlanCache();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("replays NDJSON with zero LLM calls and cacheHit: true on repeated identical requests", async () => {
    const eventDate = futureIsoDate(14);
    let llmCalls = 0;
    mockClientRef.current = createHealthyMockClient(() => {
      llmCalls += 1;
    }, eventDate);

    const payload = {
      eventType: "Tech Workshop",
      eventDate,
      budget: 30000,
      guestCount: 50,
      venueType: "indoor",
      notes: "Vegetarian snacks",
    };

    const req1 = new Request("http://localhost:3000/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.41" },
      body: JSON.stringify(payload),
    });
    const res1 = await POST(req1);
    expect(res1.status).toBe(200);
    expect(res1.headers.get("x-plan-cache")).toBe("MISS");
    const body1 = await res1.text();
    expect(llmCalls).toBeGreaterThan(0);

    const callsAfterFirst = llmCalls;

    const req2 = new Request("http://localhost:3000/api/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.41" },
      body: JSON.stringify(payload),
    });
    const res2 = await POST(req2);
    expect(res2.status).toBe(200);
    expect(res2.headers.get("x-plan-cache")).toBe("HIT");

    const lines2 = (await res2.text())
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { type: string; cacheHit?: boolean; result?: unknown });
    const final2 = lines2.find((ev) => ev.type === "final");
    expect(final2?.cacheHit).toBe(true);
    const parsed2 = PlanResultSchema.parse(final2?.result);
    expect(parsed2.cacheHit).toBe(true);
    expect(llmCalls).toBe(callsAfterFirst);
    expect(body1.length).toBeGreaterThan(0);
  });

  it("never caches simulateOutage: true or full fallback_track_a runs", async () => {
    const eventDate = futureIsoDate(14);
    let llmCalls = 0;
    mockClientRef.current = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        llmCalls += 1;
        return Promise.resolve({
          ok: false,
          reason: "unavailable_503",
          message: "Simulated outage",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };

    const basePayload = {
      eventType: "Tech Workshop",
      eventDate,
      budget: 30000,
      guestCount: 50,
      venueType: "indoor",
    };

    const outageRes = await POST(
      new Request("http://localhost:3000/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.42" },
        body: JSON.stringify({ ...basePayload, simulateOutage: true }),
      })
    );
    expect(outageRes.status).toBe(200);
    expect(outageRes.headers.get("x-plan-cache")).toBe("BYPASS");
    await outageRes.text();
    expect(llmCalls).toBe(0);

    // Next non-outage call must still invoke the LLM (outage run was not cached)
    const liveMissRes = await POST(
      new Request("http://localhost:3000/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.42" },
        body: JSON.stringify(basePayload),
      })
    );
    expect(liveMissRes.status).toBe(200);
    expect(liveMissRes.headers.get("x-plan-cache")).toBe("MISS");
    await liveMissRes.text();
    expect(llmCalls).toBeGreaterThan(0);

    // Full fallback_track_a failure run must also not be cached
    const callsBeforeRetry = llmCalls;
    const retryRes = await POST(
      new Request("http://localhost:3000/api/plan", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "198.51.100.42" },
        body: JSON.stringify(basePayload),
      })
    );
    expect(retryRes.status).toBe(200);
    expect(retryRes.headers.get("x-plan-cache")).toBe("MISS");
    await retryRes.text();
    expect(llmCalls).toBeGreaterThan(callsBeforeRetry);
  });
});
