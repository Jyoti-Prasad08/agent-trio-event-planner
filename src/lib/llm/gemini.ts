import {
  type CreateGeminiClientOptions,
  buildSharedRetryConfig,
  createSdkGenerateFn,
  formatFailResult,
  formatSuccessResult,
  resolveRuntimeConfig,
} from "./geminiConfig";
import {
  type GeminiGenerateFn,
  type GeminiGenerateRequest,
  runModelWithRetries,
} from "./geminiRetry";
import type { GenerateStructuredParams, LlmCallResult, LlmClient, LlmFailureReason } from "./types";

export type { CreateGeminiClientOptions, GeminiGenerateRequest };

const NO_FALLBACK_REASONS = new Set<LlmFailureReason>(["missing_api_key", "auth_error"]);

function assertServerSide(): void {
  if (typeof window !== "undefined") {
    throw new Error(
      "src/lib/llm/gemini.ts is server-only and cannot be executed in a browser environment."
    );
  }
}

assertServerSide();

async function tryFallbackModel<T>(args: {
  fallbackModel: string;
  primaryAttempts: number;
  shared: ReturnType<typeof buildSharedRetryConfig<T>>;
  startedAt: number;
}): Promise<LlmCallResult<T>> {
  const fallback = await runModelWithRetries({ model: args.fallbackModel, ...args.shared });
  const totalAttempts = args.primaryAttempts + fallback.attemptsUsed;
  return fallback.ok
    ? formatSuccessResult({
        data: fallback.data,
        modelUsed: fallback.modelUsed,
        attempts: totalAttempts,
        startedAt: args.startedAt,
      })
    : formatFailResult({
        reason: fallback.reason,
        message: fallback.message,
        attempts: totalAttempts,
        startedAt: args.startedAt,
      });
}

function handlePrimaryFailure<T>(args: {
  primary: Extract<Awaited<ReturnType<typeof runModelWithRetries<T>>>, { ok: false }>;
  ctx: {
    primaryModel: string;
    fallbackModel: string;
    startedAt: number;
  };
  shared: ReturnType<typeof buildSharedRetryConfig<T>>;
}): Promise<LlmCallResult<T>> | LlmCallResult<T> {
  const { primary, ctx, shared } = args;
  const canFallback =
    ctx.fallbackModel.length > 0 &&
    ctx.fallbackModel !== ctx.primaryModel &&
    !NO_FALLBACK_REASONS.has(primary.reason);
  if (canFallback) {
    return tryFallbackModel({
      fallbackModel: ctx.fallbackModel,
      primaryAttempts: primary.attemptsUsed,
      shared,
      startedAt: ctx.startedAt,
    });
  }
  return formatFailResult({
    reason: primary.reason,
    message: primary.message,
    attempts: primary.attemptsUsed,
    startedAt: ctx.startedAt,
  });
}

async function executeWithFallback<T>(ctx: {
  options: CreateGeminiClientOptions | undefined;
  params: GenerateStructuredParams<T>;
  generateFn: GeminiGenerateFn;
  primaryModel: string;
  fallbackModel: string;
  startedAt: number;
}): Promise<LlmCallResult<T>> {
  const shared = buildSharedRetryConfig(ctx.options, ctx.params, ctx.generateFn);
  const primary = await runModelWithRetries({ model: ctx.primaryModel, ...shared });
  if (primary.ok) {
    return formatSuccessResult({
      data: primary.data,
      modelUsed: primary.modelUsed,
      attempts: primary.attemptsUsed,
      startedAt: ctx.startedAt,
    });
  }
  return handlePrimaryFailure({ primary, ctx, shared });
}

function createCachedSdkResolver(
  options: CreateGeminiClientOptions | undefined
): (apiKey: string) => GeminiGenerateFn {
  let cachedSdkKey: string | undefined;
  let cachedSdkFn: GeminiGenerateFn | undefined;
  return (apiKey: string): GeminiGenerateFn => {
    if (options?.generateFn) return options.generateFn;
    if (cachedSdkFn && cachedSdkKey === apiKey) return cachedSdkFn;
    cachedSdkKey = apiKey;
    cachedSdkFn = createSdkGenerateFn(apiKey);
    return cachedSdkFn;
  };
}

/**
 * Creates a server-side Gemini structured-output client with per-attempt timeouts,
 * exponential backoff retries, automatic fallback model support, and secret redaction.
 */
export function createGeminiClient(options?: CreateGeminiClientOptions): LlmClient {
  assertServerSide();
  const resolveGenerateFn = createCachedSdkResolver(options);
  return {
    async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
      assertServerSide();
      const startedAt = Date.now();
      const cfg = resolveRuntimeConfig(options, startedAt);
      if (!cfg.ok) return cfg.result;
      return executeWithFallback({
        options,
        params,
        generateFn: resolveGenerateFn(cfg.apiKey),
        primaryModel: cfg.primaryModel,
        fallbackModel: cfg.fallbackModel,
        startedAt,
      });
    },
  };
}
