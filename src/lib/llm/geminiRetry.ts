import { classifyGeminiError, parseAndValidateJson } from "./geminiError";
import type { GenerateStructuredParams, LlmFailureReason } from "./types";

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

export type GeminiGenerateFn = (request: GeminiGenerateRequest) => Promise<GeminiGenerateResponse>;

export type ModelAttemptOutcome<T> =
  | { ok: true; data: T; modelUsed: string; attemptsUsed: number }
  | { ok: false; reason: LlmFailureReason; message: string; attemptsUsed: number };

class AttemptTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`LLM request timed out after ${String(timeoutMs)}ms`);
    this.name = "TimeoutError";
  }
}

const RETRYABLE_REASONS = new Set<LlmFailureReason>([
  "rate_limited_429",
  "unavailable_503",
  "timeout",
  "network_error",
]);

function computeBackoffMs(baseBackoffMs: number, retryIndex: number): number {
  if (baseBackoffMs <= 0) {
    return 0;
  }
  const exponential = baseBackoffMs * Math.pow(2, retryIndex);
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exponential * 0.3)));
  return exponential + jitter;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function forwardParentAbort(
  parentSignal: AbortSignal | undefined,
  controller: AbortController
): () => void {
  if (!parentSignal) return (): void => undefined;
  if (parentSignal.aborted) {
    controller.abort(parentSignal.reason);
    return (): void => undefined;
  }
  const onAbort = (): void => {
    controller.abort(parentSignal.reason);
  };
  parentSignal.addEventListener("abort", onAbort, { once: true });
  return (): void => {
    parentSignal.removeEventListener("abort", onAbort);
  };
}

function createTimeoutRace(timeoutMs: number, controller: AbortController) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const promise = new Promise<string>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new AttemptTimeoutError(timeoutMs);
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, timeoutMs);
  });
  return {
    promise,
    clear: (): void => {
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}

async function runWithTimeout(args: {
  generateFn: GeminiGenerateFn;
  request: Omit<GeminiGenerateRequest, "abortSignal">;
  timeoutMs: number;
  parentSignal?: AbortSignal | undefined;
}): Promise<string> {
  const { generateFn, request, timeoutMs, parentSignal } = args;
  if (parentSignal?.aborted) throw new AttemptTimeoutError(timeoutMs);
  const controller = new AbortController();
  const unlinkParent = forwardParentAbort(parentSignal, controller);
  const attemptPromise = generateFn({ ...request, abortSignal: controller.signal }).then((res) =>
    typeof res === "string" ? res : (res.text ?? "")
  );
  attemptPromise.catch(() => undefined);
  const timeout = createTimeoutRace(timeoutMs, controller);
  try {
    return await Promise.race([attemptPromise, timeout.promise]);
  } finally {
    unlinkParent();
    timeout.clear();
  }
}

export interface RetryAttemptConfig<T> {
  model: string;
  generateFn: GeminiGenerateFn;
  params: GenerateStructuredParams<T>;
  responseJsonSchema: Record<string, unknown>;
  timeoutMs: number;
  maxRetries: number;
  baseBackoffMs: number;
}

function buildGenerateRequest<T>(
  cfg: RetryAttemptConfig<T>
): Omit<GeminiGenerateRequest, "abortSignal"> {
  return {
    model: cfg.model,
    prompt: cfg.params.prompt,
    ...(cfg.params.systemInstruction !== undefined
      ? { systemInstruction: cfg.params.systemInstruction }
      : {}),
    ...(cfg.params.temperature !== undefined ? { temperature: cfg.params.temperature } : {}),
    ...(cfg.params.maxOutputTokens !== undefined
      ? { maxOutputTokens: cfg.params.maxOutputTokens }
      : {}),
    responseMimeType: "application/json",
    responseJsonSchema: cfg.responseJsonSchema,
  };
}

async function trySingleAttempt<T>(
  cfg: RetryAttemptConfig<T>,
  attemptsUsed: number
): Promise<ModelAttemptOutcome<T> | { retry: true; reason: LlmFailureReason; message: string }> {
  try {
    const rawText = await runWithTimeout({
      generateFn: cfg.generateFn,
      request: buildGenerateRequest(cfg),
      timeoutMs: cfg.timeoutMs,
      parentSignal: cfg.params.abortSignal,
    });
    const parsed = parseAndValidateJson(rawText, cfg.params);
    return parsed.ok
      ? { ok: true, data: parsed.data, modelUsed: cfg.model, attemptsUsed }
      : { ok: false, reason: parsed.reason, message: parsed.message, attemptsUsed };
  } catch (err) {
    const classified = classifyGeminiError(err);
    if (!cfg.params.abortSignal?.aborted && RETRYABLE_REASONS.has(classified.reason)) {
      return { retry: true, reason: classified.reason, message: classified.message };
    }
    return { ok: false, reason: classified.reason, message: classified.message, attemptsUsed };
  }
}

export async function runModelWithRetries<T>(
  cfg: RetryAttemptConfig<T>
): Promise<ModelAttemptOutcome<T>> {
  let attemptsUsed = 0;
  let lastReason: LlmFailureReason = "unknown_error";
  let lastMessage = "Unknown error";

  for (let retryIndex = 0; retryIndex <= cfg.maxRetries; retryIndex += 1) {
    if (cfg.params.abortSignal?.aborted) {
      return { ok: false, reason: "timeout", message: "Run deadline exceeded.", attemptsUsed };
    }
    attemptsUsed += 1;
    const outcome = await trySingleAttempt(cfg, attemptsUsed);
    if (!("retry" in outcome)) {
      return outcome;
    }
    lastReason = outcome.reason;
    lastMessage = outcome.message;
    if (retryIndex < cfg.maxRetries && !cfg.params.abortSignal?.aborted) {
      await sleep(computeBackoffMs(cfg.baseBackoffMs, retryIndex), cfg.params.abortSignal);
    }
  }
  return { ok: false, reason: lastReason, message: lastMessage, attemptsUsed };
}
