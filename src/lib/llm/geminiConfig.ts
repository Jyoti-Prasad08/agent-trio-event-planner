import { GoogleGenAI } from "@google/genai";
import { toGeminiJsonSchema } from "../core/schemas";
import { redactSecrets } from "../security/redact";
import type {
  GeminiGenerateFn,
  GeminiGenerateRequest,
  GeminiGenerateResponse,
} from "./geminiRetry";
import type { GenerateStructuredParams, LlmCallResult, LlmFailureReason } from "./types";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_BASE_BACKOFF_MS = 250;
const DEFAULT_MAX_RETRIES = 2;
const THINKING_REJECT_REGEX = /thinking|thinkingConfig|thinking_budget|not supported/i;

export interface CreateGeminiClientOptions {
  apiKey?: string;
  primaryModel?: string;
  fallbackModel?: string;
  timeoutMs?: number;
  baseBackoffMs?: number;
  maxRetries?: number;
  generateFn?: GeminiGenerateFn;
}

function buildGenerateConfig(request: GeminiGenerateRequest, includeMinimalThinking: boolean) {
  return {
    ...(request.systemInstruction !== undefined
      ? { systemInstruction: request.systemInstruction }
      : {}),
    ...(request.temperature !== undefined ? { temperature: request.temperature } : {}),
    ...(request.maxOutputTokens !== undefined ? { maxOutputTokens: request.maxOutputTokens } : {}),
    ...(includeMinimalThinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    responseMimeType: request.responseMimeType,
    responseJsonSchema: request.responseJsonSchema,
    abortSignal: request.abortSignal,
  };
}

function isThinkingConfigRejected(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return THINKING_REJECT_REGEX.test(message);
}

export function createSdkGenerateFn(apiKey: string): GeminiGenerateFn {
  const ai = new GoogleGenAI({ apiKey });
  return async (request: GeminiGenerateRequest): Promise<GeminiGenerateResponse> => {
    const useMinimalThinking = process.env.GEMINI_THINKING_MINIMAL !== "false";
    try {
      const response = await ai.models.generateContent({
        model: request.model,
        contents: request.prompt,
        config: buildGenerateConfig(request, useMinimalThinking),
      });
      return response.text ?? "";
    } catch (err) {
      if (useMinimalThinking && !request.abortSignal.aborted && isThinkingConfigRejected(err)) {
        const retryResponse = await ai.models.generateContent({
          model: request.model,
          contents: request.prompt,
          config: buildGenerateConfig(request, false),
        });
        return retryResponse.text ?? "";
      }
      throw err;
    }
  };
}

function readRawApiKey(options: CreateGeminiClientOptions | undefined): string {
  return (options?.apiKey ?? process.env.GEMINI_API_KEY ?? "").trim();
}

function resolveApiKey(
  options: CreateGeminiClientOptions | undefined,
  startedAt: number
): { ok: true; apiKey: string } | { ok: false; result: LlmCallResult<never> } {
  const resolvedKey = readRawApiKey(options);
  const needsKey = options?.apiKey !== undefined || !options?.generateFn;
  if (needsKey && resolvedKey.length === 0) {
    return {
      ok: false,
      result: {
        ok: false,
        reason: "missing_api_key",
        message: "GEMINI_API_KEY is not configured.",
        attempts: 0,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
  return { ok: true, apiKey: resolvedKey };
}

function pickTrimmedEnv(explicitVal: string | undefined, envKey: string): string {
  return (explicitVal ?? process.env[envKey] ?? "").trim();
}

export function resolveRuntimeConfig(
  options: CreateGeminiClientOptions | undefined,
  startedAt: number
):
  | { ok: true; apiKey: string; primaryModel: string; fallbackModel: string }
  | { ok: false; result: LlmCallResult<never> } {
  const keyRes = resolveApiKey(options, startedAt);
  if (!keyRes.ok) return keyRes;
  const primaryModel = pickTrimmedEnv(options?.primaryModel, "GEMINI_MODEL");
  if (primaryModel.length === 0) {
    return {
      ok: false,
      result: {
        ok: false,
        reason: "unknown_error",
        message: "GEMINI_MODEL is not configured.",
        attempts: 0,
        latencyMs: Date.now() - startedAt,
      },
    };
  }
  return {
    ok: true,
    apiKey: keyRes.apiKey,
    primaryModel,
    fallbackModel: pickTrimmedEnv(options?.fallbackModel, "GEMINI_FALLBACK_MODEL"),
  };
}

function pickNumber(
  primary: number | undefined,
  secondary: number | undefined,
  fallbackVal: number
): number {
  return primary ?? secondary ?? fallbackVal;
}

export function buildSharedRetryConfig<T>(
  options: CreateGeminiClientOptions | undefined,
  params: GenerateStructuredParams<T>,
  generateFn: GeminiGenerateFn
) {
  return {
    generateFn,
    params,
    responseJsonSchema: toGeminiJsonSchema(params.schema),
    timeoutMs: Math.max(1, pickNumber(params.timeoutMs, options?.timeoutMs, DEFAULT_TIMEOUT_MS)),
    maxRetries: Math.max(
      0,
      pickNumber(params.maxRetries, options?.maxRetries, DEFAULT_MAX_RETRIES)
    ),
    baseBackoffMs: options?.baseBackoffMs ?? DEFAULT_BASE_BACKOFF_MS,
  };
}

export function formatSuccessResult<T>(args: {
  data: T;
  modelUsed: string;
  attempts: number;
  startedAt: number;
}): LlmCallResult<T> {
  return {
    ok: true,
    data: args.data,
    modelUsed: args.modelUsed,
    attempts: args.attempts,
    latencyMs: Date.now() - args.startedAt,
  };
}

export function formatFailResult<T>(args: {
  reason: LlmFailureReason;
  message: string;
  attempts: number;
  startedAt: number;
}): LlmCallResult<T> {
  return {
    ok: false,
    reason: args.reason,
    message: redactSecrets(args.message),
    attempts: args.attempts,
    latencyMs: Date.now() - args.startedAt,
  };
}
