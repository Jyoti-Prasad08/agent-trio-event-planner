import { NextResponse } from "next/server";
import { z } from "zod";
import {
  type EventInput,
  EventInputSchema,
  validateEventDateNotPast,
} from "../../../lib/core/schemas";
import { redactSecrets } from "../../../lib/security/redact";
import { getTodayIstIso } from "../../../lib/server/clock";

const MAX_PAYLOAD_BYTES = 8 * 1024; // 8 KB

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function jsonError(
  status: number,
  body: Record<string, unknown>,
  headers?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

export type ParsePayloadResult =
  | { ok: true; input: EventInput; simulateOutage: boolean; today: string }
  | { ok: false; response: NextResponse };

function validateRequestHeaders(request: Request): NextResponse | null {
  const contentType = request.headers.get("content-type");
  if (!contentType?.toLowerCase().includes("application/json")) {
    return jsonError(415, {
      error: "Unsupported Media Type. Content-Type must be application/json.",
    });
  }
  const contentLength = request.headers.get("content-length");
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_PAYLOAD_BYTES) {
      return jsonError(413, {
        error: `Request payload exceeds the ${String(MAX_PAYLOAD_BYTES)} byte limit.`,
      });
    }
  }
  return null;
}

function parseJsonRecord(
  rawBody: string
): { ok: true; record: Record<string, unknown> } | { ok: false; response: NextResponse } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return { ok: false, response: jsonError(400, { error: "Malformed JSON request body." }) };
  }
  return isPlainRecord(parsed)
    ? { ok: true, record: parsed }
    : { ok: false, response: jsonError(400, { error: "Request body must be a JSON object." }) };
}

async function readJsonBody(
  request: Request
): Promise<{ ok: true; record: Record<string, unknown> } | { ok: false; response: NextResponse }> {
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch (err) {
    return {
      ok: false,
      response: jsonError(400, { error: redactSecrets(err) || "Failed to read request body." }),
    };
  }
  if (Buffer.byteLength(rawBody, "utf8") > MAX_PAYLOAD_BYTES) {
    return {
      ok: false,
      response: jsonError(413, {
        error: `Request payload exceeds the ${String(MAX_PAYLOAD_BYTES)} byte limit.`,
      }),
    };
  }
  return parseJsonRecord(rawBody);
}

function validateParsedRecord(record: Record<string, unknown>): ParsePayloadResult {
  const inputValidation = EventInputSchema.safeParse(record);
  if (!inputValidation.success) {
    return {
      ok: false,
      response: jsonError(400, {
        error: "Invalid event input.",
        fieldErrors: z.flattenError(inputValidation.error).fieldErrors,
      }),
    };
  }
  const today = getTodayIstIso();
  const validatedInput = inputValidation.data;
  if (!validateEventDateNotPast(validatedInput.eventDate, today)) {
    return {
      ok: false,
      response: jsonError(400, {
        error: "Invalid event input.",
        fieldErrors: {
          eventDate: [
            `Event date (${validatedInput.eventDate}) cannot be earlier than today (${today}).`,
          ],
        },
      }),
    };
  }
  return { ok: true, input: validatedInput, simulateOutage: record.simulateOutage === true, today };
}

export async function parseAndValidatePlanRequest(request: Request): Promise<ParsePayloadResult> {
  const headerErr = validateRequestHeaders(request);
  if (headerErr !== null) {
    return { ok: false, response: headerErr };
  }
  const bodyResult = await readJsonBody(request);
  if (!bodyResult.ok) {
    return bodyResult;
  }
  return validateParsedRecord(bodyResult.record);
}
