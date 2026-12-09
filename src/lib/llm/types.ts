import { z } from "zod";

export type LlmFailureReason =
  | "missing_api_key"
  | "rate_limited_429"
  | "unavailable_503"
  | "timeout"
  | "invalid_json"
  | "schema_mismatch"
  | "auth_error"
  | "network_error"
  | "unknown_error";

export type LlmCallResult<T> =
  | {
      ok: true;
      data: T;
      modelUsed: string;
      attempts: number;
      latencyMs: number;
    }
  | {
      ok: false;
      reason: LlmFailureReason;
      message: string;
      attempts: number;
      latencyMs: number;
    };

export interface GenerateStructuredParams<T> {
  systemInstruction?: string;
  prompt: string;
  schema: z.ZodType<T>;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal | undefined;
}

export interface LlmClient {
  generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>>;
}
