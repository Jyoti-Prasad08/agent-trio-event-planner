import { type PlanStreamEvent, runAgentTrio } from "../../../lib/agents/orchestrator";
import { type PlanResult, PlanResultSchema } from "../../../lib/core/schemas";
import { detectPromptInjection } from "../../../lib/security/injection";
import { validateSameOrigin } from "../../../lib/security/origin";
import { redactSecrets } from "../../../lib/security/redact";
import { type ServerContainer, getServerContainer } from "../../../lib/server/container";
import { type CachedPlanEntry, buildPlanCacheKey } from "../../../lib/server/planCache";
import { type ParsePayloadResult, jsonError, parseAndValidatePlanRequest } from "./requestParser";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isCacheableResult(
  parsed: Extract<ParsePayloadResult, { ok: true }>,
  result: PlanResult
): boolean {
  if (parsed.simulateOutage || result.mode === "fallback_track_a") {
    return false;
  }
  return !result.roundTraces.some((trace) => trace.deadlineExceeded === true);
}

function buildCacheHitResult(result: PlanResult): PlanResult {
  const roundTraces = result.roundTraces.map((trace, idx, list) =>
    idx === list.length - 1 ? { ...trace, cacheHit: true } : trace
  );
  return { ...result, roundTraces, cacheHit: true };
}

function createCachedNdjsonStream(cached: CachedPlanEntry): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller): void {
      const enqueue = (event: PlanStreamEvent): void => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      for (const ev of cached.events) {
        if (ev.type === "round") {
          enqueue({ ...ev, trace: { ...ev.trace, cacheHit: true } });
        } else {
          enqueue(ev);
        }
      }
      enqueue({
        type: "final",
        result: buildCacheHitResult(cached.result),
        cacheHit: true,
        timestamp: new Date().toISOString(),
      });
      controller.close();
    },
  });
}

function recordAndForwardEvent(
  recordedEvents: PlanStreamEvent[],
  writeEvent: (event: PlanStreamEvent) => void
): (event: PlanStreamEvent) => void {
  return (event: PlanStreamEvent): void => {
    if (event.type !== "final" && event.type !== "error") {
      recordedEvents.push(event);
    }
    writeEvent(event);
  };
}

function finalizeStreamedPlan(args: {
  parsed: Extract<ParsePayloadResult, { ok: true }>;
  container: ServerContainer;
  cacheKey: string;
  result: PlanResult;
  recordedEvents: PlanStreamEvent[];
  writeEvent: (event: PlanStreamEvent) => void;
}): void {
  const { parsed, container, cacheKey, result, recordedEvents, writeEvent } = args;
  const validatedResult = PlanResultSchema.parse(result);
  if (isCacheableResult(parsed, validatedResult)) {
    container.planCache.set(cacheKey, { result: validatedResult, events: recordedEvents });
  }
  writeEvent({ type: "final", result: validatedResult, timestamp: new Date().toISOString() });
}

async function streamPlanExecution(args: {
  parsed: Extract<ParsePayloadResult, { ok: true }>;
  container: ServerContainer;
  cacheKey: string;
  writeEvent: (event: PlanStreamEvent) => void;
}): Promise<void> {
  const { parsed, container, cacheKey, writeEvent } = args;
  const recordedEvents: PlanStreamEvent[] = [];
  try {
    const result = await runAgentTrio({
      input: parsed.input,
      today: parsed.today,
      team: container.geminiTeam,
      fallbackTeam: container.rulesTeam,
      simulateOutage: parsed.simulateOutage,
      onEvent: recordAndForwardEvent(recordedEvents, writeEvent),
    });
    finalizeStreamedPlan({ parsed, container, cacheKey, result, recordedEvents, writeEvent });
  } catch (err) {
    const error = redactSecrets(err) || "Unexpected error while generating event plan.";
    writeEvent({
      type: "error",
      error,
      code: "PLAN_EXECUTION_ERROR",
      timestamp: new Date().toISOString(),
    });
  }
}

function createPlanNdjsonStream(
  parsed: Extract<ParsePayloadResult, { ok: true }>,
  container: ServerContainer,
  cacheKey: string
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller): Promise<void> {
      const writeEvent = (event: PlanStreamEvent): void => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      try {
        await streamPlanExecution({ parsed, container, cacheKey, writeEvent });
      } finally {
        controller.close();
      }
    },
  });
}

function buildRateLimitResponse(rateLimit: {
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
}): Response {
  return jsonError(
    429,
    {
      error: "Too many planning requests. Please retry later.",
      retryAfterSeconds: rateLimit.retryAfterSeconds,
    },
    {
      "Retry-After": String(rateLimit.retryAfterSeconds),
      "X-RateLimit-Limit": String(rateLimit.limit),
      "X-RateLimit-Remaining": String(rateLimit.remaining),
    }
  );
}

function buildStreamHeaders(params: {
  rateLimit: { limit: number; remaining: number };
  injectionDetected: boolean;
  cacheStatus: "HIT" | "MISS" | "BYPASS";
}): Record<string, string> {
  return {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-RateLimit-Limit": String(params.rateLimit.limit),
    "X-RateLimit-Remaining": String(params.rateLimit.remaining),
    "X-Plan-Cache": params.cacheStatus,
    ...(params.injectionDetected ? { "X-Prompt-Injection-Detected": "true" } : {}),
  };
}

function respondWithPlanStream(args: {
  parsed: Extract<ParsePayloadResult, { ok: true }>;
  container: ServerContainer;
  rateLimit: { limit: number; remaining: number };
}): Response {
  const { parsed, container, rateLimit } = args;
  const injectionCheck = detectPromptInjection(parsed.input.notes ?? "");
  const cacheKey = buildPlanCacheKey(parsed.input, parsed.today);
  const cached = !parsed.simulateOutage ? container.planCache.get(cacheKey) : undefined;
  if (cached !== undefined) {
    return new Response(createCachedNdjsonStream(cached), {
      status: 200,
      headers: buildStreamHeaders({
        rateLimit,
        injectionDetected: injectionCheck.detected,
        cacheStatus: "HIT",
      }),
    });
  }
  return new Response(createPlanNdjsonStream(parsed, container, cacheKey), {
    status: 200,
    headers: buildStreamHeaders({
      rateLimit,
      injectionDetected: injectionCheck.detected,
      cacheStatus: parsed.simulateOutage ? "BYPASS" : "MISS",
    }),
  });
}

/**
 * POST /api/plan
 * Validates same-origin, rate limits, and payload bounds, serves cached NDJSON replays
 * on matching canonical inputs, or runs the Agent Trio orchestrator under a hard deadline.
 */
export async function POST(request: Request): Promise<Response> {
  const originCheck = validateSameOrigin(request);
  if (!originCheck.ok) {
    return jsonError(403, { error: "Cross-origin requests are not allowed." });
  }
  const container = getServerContainer();
  const rateLimit = container.rateLimiter.check(container.extractClientIp(request));
  if (!rateLimit.allowed) {
    return buildRateLimitResponse(rateLimit);
  }
  const parsed = await parseAndValidatePlanRequest(request);
  if (!parsed.ok) {
    return parsed.response;
  }
  return respondWithPlanStream({ parsed, container, rateLimit });
}
