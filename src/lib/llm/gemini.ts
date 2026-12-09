import { GoogleGenAI } from "@google/genai";
import { toGeminiJsonSchema } from "../core/schemas";
import { redactSecrets } from "../security/redact";
import type {
  GenerateStructuredParams,
  LlmCallResult,
  LlmClient,
  LlmFailureReason,
} from "./types";

const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_BASE_BACKOFF_MS = 250;
const DEFAULT_MAX_RETRIES = 2;

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "src/lib/llm/gemini.ts is server-only and cannot be executed in a browser environment."
    );
  }
}

assertServerSide();

export interface GeminiGenerateRequest {
  model: string;
  prompt: string;
  systemInstruction?: string;
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType: "application/json";
  responseJsonSchema: Record<string, unknown>;
  abortSignal: AbortSignal;
}

export type GeminiGenerateResponse = string | { text?: string | undefined };

export type GeminiGenerateFn = (
  request: GeminiGenerateRequest
) => Promise<GeminiGenerateResponse>;

export interface CreateGeminiClientOptions {
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  timeoutMs?: number;
  baseBackoffMs?: number;
  maxRetries?: number;
  generateFn?: GeminiGenerateFn;
}

class AttemptTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`LLM request timed out after ${timeoutMs}ms`);
    this.name = "TimeoutError";
  }
}

interface ModelAttemptFailure {
  ok: false;
  reason: LlmFailureReason;
  message: string;
  attemptsUsed: number;
}

interface ModelAttemptSuccess<T> {
  ok: true;
  data: T;
  modelUsed: string;
  attemptsUsed: number;
}

type ModelAttemptOutcome<T> = ModelAttemptSuccess<T> | ModelAttemptFailure;

const RETRYABLE_REASONS = new Set<LlmFailureReason>([
  "rate_limited_429",
  "unavailable_503",
  "timeout",
  "network_error",
]);

const NO_FALLBACK_REASONS = new Set<LlmFailureReason>([
  "missing_api_key",
  "auth_error",
]);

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
  const direct =
    readNumericField(err, "status") ?? readNumericField(err, "statusCode");
  if (direct !== undefined) {
    return direct;
  }
  if (isRecord(err.cause)) {
    return (
      readNumericField(err.cause, "status") ??
      readNumericField(err.cause, "statusCode")
    );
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

function classifyError(err: unknown): { reason: LlmFailureReason; message: string } {
  const safeMessage = redactSecrets(err) || "Unknown LLM error";
  const status = extractStatus(err);
  const code = extractCode(err)?.toUpperCase();
  const name = err instanceof Error ? err.name : "";

  if (
    name === "TimeoutError" ||
    name === "AbortError" ||
    status === 408 ||
    status === 504 ||
    code === "ETIMEDOUT" ||
    code === "ABORT_ERR" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT" ||
    /\b(timed?\s*out|timeout|deadline exceeded)\b/i.test(safeMessage)
  ) {
    return { reason: "timeout", message: safeMessage };
  }

  if (
    status === 401 ||
    status === 403 ||
    /\b(401|403|unauthorized|unauthenticated|forbidden|permission_denied|api[_ ]key[_ ]invalid|invalid api key)\b/i.test(
      safeMessage
    )
  ) {
    return { reason: "auth_error", message: safeMessage };
  }

  if (
    status === 429 ||
    /\b(429|rate[_ ]?limit|too many requests|resource_exhausted|quota exceeded)\b/i.test(
      safeMessage
    )
  ) {
    return { reason: "rate_limited_429", message: safeMessage };
  }

  if (
    status === 503 ||
    status === 502 ||
    /\b(503|service unavailable|unavailable|overloaded)\b/i.test(safeMessage)
  ) {
    return { reason: "unavailable_503", message: safeMessage };
  }

  if (
    code === "ECONNRESET" ||
    code === "ECONNREFUSED" ||
    code === "ENOTFOUND" ||
    code === "EAI_AGAIN" ||
    code === "EHOSTUNREACH" ||
    code === "ENETUNREACH" ||
    code === "EPIPE" ||
    code === "FETCH_ERROR" ||
    /\b(econnreset|econnrefused|enotfound|network|socket hang up|fetch failed)\b/i.test(
      safeMessage
    )
  ) {
    return { reason: "network_error", message: safeMessage };
  }

  return { reason: "unknown_error", message: safeMessage };
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }

  if (trimmed.startsWith("```")) {
    const fencedMatch = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```\s*$/i);
    if (fencedMatch && fencedMatch[1] !== undefined) {
      return fencedMatch[1].trim();
    }
  }

  return trimmed;
}

function parseAndValidateJson<T>(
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

  const validation = params.schema.safeParse(parsed);
  if (!validation.success) {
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

  return { ok: true, data: validation.data };
}

function computeBackoffMs(baseBackoffMs: number, retryIndex: number): number {
  if (baseBackoffMs <= 0) {
    return 0;
  }
  const exponential = baseBackoffMs * Math.pow(2, retryIndex);
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exponential * 0.3)));
  return exponential + jitter;
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function runWithTimeout(
  generateFn: GeminiGenerateFn,
  request: Omit<GeminiGenerateRequest, "abortSignal">,
  timeoutMs: number
): Promise<string> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const attemptPromise = generateFn({
    ...request,
    abortSignal: controller.signal,
  }).then((res) => (typeof res === "string" ? res : (res.text ?? "")));

  // Prevent unhandled rejections if the underlying call rejects after timeout wins the race.
  attemptPromise.catch(() => undefined);

  const timeoutPromise = new Promise<string>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new AttemptTimeoutError(timeoutMs);
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });

  try {
    return await Promise.race([attemptPromise, timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function createSdkGenerateFn(apiKey: string): GeminiGenerateFn {
  const ai = new GoogleGenAI({ apiKey });
  return async (request: GeminiGenerateRequest): Promise<GeminiGenerateResponse> => {
    const response = await ai.models.generateContent({
      model: request.model,
      contents: request.prompt,
      config: {
        systemInstruction: request.systemInstruction,
        temperature: request.temperature,
        maxOutputTokens: request.maxOutputTokens,
        responseMimeType: request.responseMimeType,
        responseJsonSchema: request.responseJsonSchema,
        abortSignal: request.abortSignal,
      },
    });
    return response.text ?? "";
  };
}

/**
 * Creates a server-side Gemini structured-output client with per-attempt timeouts,
 * exponential backoff retries on transient errors, automatic fallback model support,
 * strict JSON + Zod validation, and secret redaction.
 */
export function createGeminiClient(options?: CreateGeminiClientOptions): LlmClient {
  assertServerSide();

  const configuredTimeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const configuredBaseBackoffMs = options?.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS;
  const configuredMaxRetries = options?.maxRetries ?? DEFAULT_MAX_RETRIES;

  let cachedSdkKey: string | undefined;
  let cachedSdkFn: GeminiGenerateFn | undefined;

  function resolveGenerateFn(apiKey: string): GeminiGenerateFn {
    if (options?.generateFn) {
      return options.generateFn;
    }
    if (cachedSdkFn && cachedSdkKey === apiKey) {
      return cachedSdkFn;
    }
    cachedSdkKey = apiKey;
    cachedSdkFn = createSdkGenerateFn(apiKey);
    return cachedSdkFn;
  }

  async function runModelWithRetries<T>(
    model: string,
    generateFn: GeminiGenerateFn,
    params: GenerateStructuredParams<T>,
    responseJsonSchema: Record<string, unknown>,
    timeoutMs: number,
    maxRetries: number
  ): Promise<ModelAttemptOutcome<T>> {
    let attemptsUsed = 0;
    let lastReason: LlmFailureReason = "unknown_error";
    let lastMessage = "Unknown error";

    for (let retryIndex = 0; retryIndex <= maxRetries; retryIndex += 1) {
      attemptsUsed += 1;
      try {
        const rawText = await runWithTimeout(
          generateFn,
          {
            model,
            prompt: params.prompt,
            systemInstruction: params.systemInstruction,
            temperature: params.temperature,
            maxOutputTokens: params.maxOutputTokens,
            responseMimeType: "application/json",
            responseJsonSchema,
          },
          timeoutMs
        );

        const parsed = parseAndValidateJson(rawText, params);
        if (!parsed.ok) {
          return {
            ok: false,
            reason: parsed.reason,
            message: parsed.message,
            attemptsUsed,
          };
        }

        return {
          ok: true,
          data: parsed.data,
          modelUsed: model,
          attemptsUsed,
        };
      } catch (err) {
        const classified = classifyError(err);
        lastReason = classified.reason;
        lastMessage = classified.message;

        const canRetry =
          RETRYABLE_REASONS.has(classified.reason) && retryIndex < maxRetries;
        if (!canRetry) {
          return {
            ok: false,
            reason: lastReason,
            message: lastMessage,
            attemptsUsed,
          };
        }

        const backoffMs = computeBackoffMs(configuredBaseBackoffMs, retryIndex);
        await sleep(backoffMs);
      }
    }

    return {
      ok: false,
      reason: lastReason,
      message: lastMessage,
      attemptsUsed,
    };
  }

  return {
    async generateStructured<T>(
      params: GenerateStructuredParams<T>
    ): Promise<LlmCallResult<T>> {
      assertServerSide();
      const startedAt = Date.now();

      const explicitApiKey = options?.apiKey;
      const resolvedApiKey =
        explicitApiKey !== undefined
          ? explicitApiKey.trim()
          : (process.env.GEMINI_API_KEY?.trim() ?? "");

      if (
        (explicitApiKey !== undefined && resolvedApiKey.length === 0) ||
        (!options?.generateFn && resolvedApiKey.length === 0)
      ) {
        return {
          ok: false,
          reason: "missing_api_key",
          message: "GEMINI_API_KEY is not configured.",
          attempts: 0,
          latencyMs: Date.now() - startedAt,
        };
      }

      const primaryModel =
        (options?.primaryModel ?? process.env.GEMINI_MODEL ?? "").trim();
      if (primaryModel.length === 0) {
        return {
          ok: false,
          reason: "unknown_error",
          message: "GEMINI_MODEL is not configured.",
          attempts: 0,
          latencyMs: Date.now() - startedAt,
        };
      }

      const fallbackModel =
        (options?.fallbackModel ?? process.env.GEMINI_FALLBACK_MODEL ?? "").trim();

      const timeoutMs = Math.max(1, params.timeoutMs ?? configuredTimeoutMs);
      const maxRetries = Math.max(0, params.maxRetries ?? configuredMaxRetries);
      const responseJsonSchema = toGeminiJsonSchema(params.schema as Parameters<typeof toGeminiJsonSchema>[0]);
      const generateFn = resolveGenerateFn(resolvedApiKey);

      const primaryOutcome = await runModelWithRetries(
        primaryModel,
        generateFn,
        params,
        responseJsonSchema,
        timeoutMs,
        maxRetries
      );

      if (primaryOutcome.ok) {
        return {
          ok: true,
          data: primaryOutcome.data,
          modelUsed: primaryOutcome.modelUsed,
          attempts: primaryOutcome.attemptsUsed,
          latencyMs: Date.now() - startedAt,
        };
      }

      let totalAttempts = primaryOutcome.attemptsUsed;
      let finalReason = primaryOutcome.reason;
      let finalMessage = primaryOutcome.message;

      const shouldFallback =
        fallbackModel.length > 0 &&
        fallbackModel !== primaryModel &&
        !NO_FALLBACK_REASONS.has(primaryOutcome.reason);

      if (shouldFallback) {
        const fallbackOutcome = await runModelWithRetries(
          fallbackModel,
          generateFn,
          params,
          responseJsonSchema,
          timeoutMs,
          maxRetries
        );
        totalAttempts += fallbackOutcome.attemptsUsed;

        if (fallbackOutcome.ok) {
          return {
            ok: true,
            data: fallbackOutcome.data,
            modelUsed: fallbackOutcome.modelUsed,
            attempts: totalAttempts,
            latencyMs: Date.now() - startedAt,
          };
        }

        finalReason = fallbackOutcome.reason;
        finalMessage = fallbackOutcome.message;
      }

      return {
        ok: false,
        reason: finalReason,
        message: redactSecrets(finalMessage),
        attempts: totalAttempts,
        latencyMs: Date.now() - startedAt,
      };
    },
  };
}
