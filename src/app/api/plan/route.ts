import { NextResponse } from "next/server";
import { type PlanStreamEvent, runAgentTrio } from "../../../lib/agents/orchestrator";
import {
  EventInputSchema,
  PlanResultSchema,
  validateEventDateNotPast,
} from "../../../lib/core/schemas";
import { createGeminiClient } from "../../../lib/llm/gemini";
import { detectPromptInjection } from "../../../lib/security/injection";
import { checkRateLimit, extractClientIp } from "../../../lib/security/rateLimit";
import { redactSecrets } from "../../../lib/security/redact";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PAYLOAD_BYTES = 16 * 1024; // 16 KB

function getServerTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonError(
  status: number,
  body: Record<string, unknown>,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...headers,
    },
  });
}

/**
 * POST /api/plan
 * Validates event inputs, enforces rate limits and payload bounds,
 * runs the Agent Trio orchestrator, and streams NDJSON events.
 */
export async function POST(request: Request): Promise<Response> {
  const clientIp = extractClientIp(request);
  const rateLimit = checkRateLimit(clientIp);
  if (!rateLimit.allowed) {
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

  const contentTypeHeader = request.headers.get("content-type");
  if (
    contentTypeHeader === null ||
    !contentTypeHeader.toLowerCase().includes("application/json")
  ) {
    return jsonError(415, {
      error: "Unsupported Media Type. Content-Type must be application/json.",
    });
  }

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_PAYLOAD_BYTES) {
      return jsonError(413, {
        error: `Request payload exceeds the ${MAX_PAYLOAD_BYTES} byte limit.`,
      });
    }
  }

  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch (err) {
    return jsonError(400, {
      error: redactSecrets(err) || "Failed to read request body.",
    });
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_PAYLOAD_BYTES) {
    return jsonError(413, {
      error: `Request payload exceeds the ${MAX_PAYLOAD_BYTES} byte limit.`,
    });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return jsonError(400, {
      error: "Malformed JSON request body.",
    });
  }

  if (!isPlainRecord(parsedJson)) {
    return jsonError(400, {
      error: "Request body must be a JSON object.",
    });
  }

  const inputValidation = EventInputSchema.safeParse(parsedJson);
  if (!inputValidation.success) {
    return jsonError(400, {
      error: "Invalid event input.",
      fieldErrors: inputValidation.error.flatten().fieldErrors,
    });
  }

  const today = getServerTodayIso();
  const validatedInput = inputValidation.data;
  if (!validateEventDateNotPast(validatedInput.eventDate, today)) {
    return jsonError(400, {
      error: "Invalid event input.",
      fieldErrors: {
        eventDate: [
          `Event date (${validatedInput.eventDate}) cannot be earlier than today (${today}).`,
        ],
      },
    });
  }

  const simulateOutage = parsedJson.simulateOutage === true;
  const injectionCheck = detectPromptInjection(validatedInput.notes ?? "");

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller): Promise<void> {
      const writeEvent = (event: PlanStreamEvent): void => {
        controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };

      try {
        const client = createGeminiClient();
        const result = await runAgentTrio({
          input: validatedInput,
          today,
          client,
          simulateOutage,
          onEvent: writeEvent,
        });

        const validatedResult = PlanResultSchema.parse(result);
        writeEvent({
          type: "final",
          result: validatedResult,
          timestamp: new Date().toISOString(),
        });
      } catch (err) {
        const safeMessage =
          redactSecrets(err) || "Unexpected error while generating event plan.";
        writeEvent({
          type: "error",
          error: safeMessage,
          code: "PLAN_EXECUTION_ERROR",
          timestamp: new Date().toISOString(),
        });
      } finally {
        controller.close();
      }
    },
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/x-ndjson; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-RateLimit-Limit": String(rateLimit.limit),
    "X-RateLimit-Remaining": String(rateLimit.remaining),
  };

  if (injectionCheck.detected) {
    headers["X-Prompt-Injection-Detected"] = "true";
  }

  return new Response(stream, {
    status: 200,
    headers,
  });
}
