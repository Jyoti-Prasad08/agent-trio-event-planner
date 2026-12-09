import { redactSecrets } from "../security/redact";
import type { GenerateStructuredParams, LlmFailureReason } from "./types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readNumericField(obj: Record<string, unknown>, key: string): number | undefined {
  const val = obj[key];
  return typeof val === "number" && Number.isFinite(val) ? val : undefined;
}

function readStringField(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  return typeof val === "string" ? val : undefined;
}

function extractStatus(err: unknown): number | undefined {
  if (!isRecord(err)) {
    return undefined;
  }
  const direct = readNumericField(err, "status") ?? readNumericField(err, "statusCode");
  if (direct !== undefined) {
    return direct;
  }
  if (isRecord(err.cause)) {
    return readNumericField(err.cause, "status") ?? readNumericField(err.cause, "statusCode");
  }
  return undefined;
}

function extractCode(err: unknown): string | undefined {
  if (!isRecord(err)) {
    return undefined;
  }
  const direct = readStringField(err, "code");
  if (direct !== undefined) {
    return direct;
  }
  if (isRecord(err.cause)) {
    return readStringField(err.cause, "code");
  }
  return undefined;
}

const TIMEOUT_CODES = new Set([
  "ETIMEDOUT",
  "ABORT_ERR",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
]);

const NETWORK_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ENOTFOUND",
  "EAI_AGAIN",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "FETCH_ERROR",
]);

const ERROR_MATCHERS: readonly {
  reason: LlmFailureReason;
  test: (info: {
    status?: number | undefined;
    code?: string | undefined;
    name: string;
    msg: string;
  }) => boolean;
}[] = [
  {
    reason: "timeout",
    test: ({ status, code, name, msg }) =>
      name === "TimeoutError" ||
      name === "AbortError" ||
      status === 408 ||
      status === 504 ||
      (code !== undefined && TIMEOUT_CODES.has(code)) ||
      /\b(timed?\s*out|timeout|deadline exceeded)\b/i.test(msg),
  },
  {
    reason: "auth_error",
    test: ({ status, msg }) =>
      status === 401 ||
      status === 403 ||
      /\b(401|403|unauthorized|unauthenticated|forbidden|permission_denied|api[_ ]key[_ ]invalid|invalid api key)\b/i.test(
        msg
      ),
  },
  {
    reason: "rate_limited_429",
    test: ({ status, msg }) =>
      status === 429 ||
      /\b(429|rate[_ ]?limit|too many requests|resource_exhausted|quota exceeded)\b/i.test(msg),
  },
  {
    reason: "unavailable_503",
    test: ({ status, msg }) =>
      status === 503 ||
      status === 502 ||
      /\b(503|service unavailable|unavailable|overloaded)\b/i.test(msg),
  },
  {
    reason: "network_error",
    test: ({ code, msg }) =>
      (code !== undefined && NETWORK_CODES.has(code)) ||
      /\b(econnreset|econnrefused|enotfound|network|socket hang up|fetch failed)\b/i.test(msg),
  },
];

export function classifyGeminiError(err: unknown): {
  reason: LlmFailureReason;
  message: string;
} {
  const msg = redactSecrets(err) || "Unknown LLM error";
  const info = {
    status: extractStatus(err),
    code: extractCode(err)?.toUpperCase(),
    name: err instanceof Error ? err.name : "",
    msg,
  };
  const matched = ERROR_MATCHERS.find((m) => m.test(info));
  return { reason: matched?.reason ?? "unknown_error", message: msg };
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || !trimmed.startsWith("```")) {
    return trimmed;
  }
  const lines = trimmed.split(/\r?\n/);
  if (lines.length >= 2 && lines.at(-1)?.trim() === "```") {
    return lines.slice(1, -1).join("\n").trim();
  }
  return trimmed;
}

function validateParsedSchema<T>(
  parsed: unknown,
  params: GenerateStructuredParams<T>
): { ok: true; data: T } | { ok: false; reason: "schema_mismatch"; message: string } {
  const validation = params.schema.safeParse(parsed);
  if (validation.success) {
    return { ok: true, data: validation.data };
  }
  const issueSummary = validation.error.issues
    .slice(0, 3)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
  return {
    ok: false,
    reason: "schema_mismatch",
    message: redactSecrets(`Schema validation failed: ${issueSummary}`),
  };
}

export function parseAndValidateJson<T>(
  rawText: string,
  params: GenerateStructuredParams<T>
):
  | { ok: true; data: T }
  | { ok: false; reason: "invalid_json" | "schema_mismatch"; message: string } {
  const cleaned = extractJsonText(rawText);
  if (cleaned.length === 0) {
    return {
      ok: false,
      reason: "invalid_json",
      message: "Model returned empty output instead of JSON.",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    return {
      ok: false,
      reason: "invalid_json",
      message: `Invalid JSON from model: ${redactSecrets(err)}`,
    };
  }
  return validateParsedSchema(parsed, params);
}
