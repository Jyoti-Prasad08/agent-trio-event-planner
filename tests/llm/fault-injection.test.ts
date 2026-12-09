import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createGeminiClient, type GeminiGenerateRequest } from "../../src/lib/llm/gemini";
import { redactSecrets } from "../../src/lib/security/redact";

const SampleSchema = z.object({
  title: z.string().min(1),
  count: z.number().int().min(1),
});

const PRIMARY_MODEL = "test-primary-model";
const FALLBACK_MODEL = "test-fallback-model";

function makeStatusError(status: number, message: string): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

describe("redactSecrets", () => {
  it("strips Gemini API keys, Bearer tokens, query key params, and stack traces", () => {
    const fakeKey = "AIzaSyFakeKeyForRedactionTest1234567890";
    const err = new Error(
      `POST https://generativelanguage.googleapis.com/v1beta/models?key=${fakeKey} failed with Bearer secret.jwt.token_123 and key=${fakeKey}`
    );
    err.stack = `Error: ${err.message}\n    at doRequest (D:\\workspace\\secret\\client.ts:42:13)\n    at async run (D:\\workspace\\secret\\runner.ts:10:5)`;

    const redacted = redactSecrets(err);

    expect(redacted).not.toContain(fakeKey);
    expect(redacted).not.toContain("secret.jwt.token_123");
    expect(redacted).not.toContain("doRequest");
    expect(redacted).not.toContain("client.ts:42:13");
    expect(redacted).toContain("Bearer [REDACTED_TOKEN]");
    expect(redacted).toContain("[REDACTED_API_KEY]");
  });
});

describe("Gemini client fault injection", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("retries with backoff on 429 rate limit and succeeds on retry", async () => {
    const calls: string[] = [];
    const seenRequests: GeminiGenerateRequest[] = [];

    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      baseBackoffMs: 1,
      maxRetries: 2,
      timeoutMs: 500,
      generateFn: (req) => {
        calls.push(req.model);
        seenRequests.push(req);
        if (calls.length < 3) {
          return Promise.reject(
            makeStatusError(429, "429 RESOURCE_EXHAUSTED: rate limit exceeded")
          );
        }
        return Promise.resolve(JSON.stringify({ title: "Recovered Event", count: 5 }));
      },
    });

    const result = await client.generateStructured({
      systemInstruction: "Return JSON only",
      prompt: "Plan item",
      schema: SampleSchema,
      temperature: 0.2,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({ title: "Recovered Event", count: 5 });
      expect(result.modelUsed).toBe(PRIMARY_MODEL);
      expect(result.attempts).toBe(3);
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    }
    expect(calls).toEqual([PRIMARY_MODEL, PRIMARY_MODEL, PRIMARY_MODEL]);
    expect(seenRequests[0]?.responseMimeType).toBe("application/json");
    expect(seenRequests[0]?.responseJsonSchema).toMatchObject({ type: "object" });
  });

  it("switches to GEMINI_FALLBACK_MODEL after persistent 503 failure on primary and succeeds", async () => {
    process.env.GEMINI_MODEL = PRIMARY_MODEL;
    process.env.GEMINI_FALLBACK_MODEL = FALLBACK_MODEL;

    const calls: string[] = [];
    const client = createGeminiClient({
      baseBackoffMs: 0,
      maxRetries: 2,
      timeoutMs: 500,
      generateFn: (req) => {
        calls.push(req.model);
        if (req.model === PRIMARY_MODEL) {
          return Promise.reject(makeStatusError(503, "503 Service Unavailable"));
        }
        return Promise.resolve(JSON.stringify({ title: "Fallback Success", count: 2 }));
      },
    });

    const result = await client.generateStructured({
      prompt: "Plan item",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({ title: "Fallback Success", count: 2 });
      expect(result.modelUsed).toBe(FALLBACK_MODEL);
      expect(result.attempts).toBe(4);
    }
    expect(calls).toEqual([PRIMARY_MODEL, PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL]);
  });

  it("classifies per-attempt deadline exceeded as 'timeout' and falls back cleanly", async () => {
    const calls: string[] = [];

    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      timeoutMs: 25,
      baseBackoffMs: 0,
      maxRetries: 1,
      generateFn: async (req) => {
        calls.push(req.model);
        return await new Promise<string>((_resolve, reject) => {
          req.abortSignal.addEventListener("abort", () => {
            const err = new Error("Aborted due to deadline");
            err.name = "AbortError";
            reject(err);
          });
        });
      },
    });

    const result = await client.generateStructured({
      prompt: "Slow request",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("timeout");
      expect(result.attempts).toBe(4);
      expect(result.message.toLowerCase()).toContain("timed out");
    }
    expect(calls).toEqual([PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL, FALLBACK_MODEL]);
  });

  it("recovers on fallback model when primary times out", async () => {
    const calls: string[] = [];

    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      timeoutMs: 25,
      baseBackoffMs: 0,
      maxRetries: 1,
      generateFn: async (req) => {
        calls.push(req.model);
        if (req.model === PRIMARY_MODEL) {
          return await new Promise<string>(() => {
            // Intentionally never resolves to verify Promise race timeout without signal listener.
          });
        }
        return JSON.stringify({ title: "Fast Fallback", count: 1 });
      },
    });

    const result = await client.generateStructured({
      prompt: "Timeout primary, succeed fallback",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.modelUsed).toBe(FALLBACK_MODEL);
      expect(result.data).toEqual({ title: "Fast Fallback", count: 1 });
      expect(result.attempts).toBe(3);
    }
    expect(calls).toEqual([PRIMARY_MODEL, PRIMARY_MODEL, FALLBACK_MODEL]);
  });

  it("classifies invalid non-JSON output as 'invalid_json'", async () => {
    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      baseBackoffMs: 0,
      maxRetries: 2,
      generateFn: () => Promise.resolve("Sure! Here is a non-JSON response that cannot be parsed."),
    });

    const result = await client.generateStructured({
      prompt: "Give JSON",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("invalid_json");
      expect(result.attempts).toBe(2);
    }
  });

  it("extracts JSON safely when wrapped in stray markdown fences", async () => {
    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      baseBackoffMs: 0,
      generateFn: () => Promise.resolve('```json\n{"title":"Fenced JSON","count":3}\n```'),
    });

    const result = await client.generateStructured({
      prompt: "Give JSON",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({ title: "Fenced JSON", count: 3 });
    }
  });

  it("classifies valid JSON violating Zod schema as 'schema_mismatch'", async () => {
    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      baseBackoffMs: 0,
      maxRetries: 2,
      generateFn: () => Promise.resolve(JSON.stringify({ title: "", count: 0 })),
    });

    const result = await client.generateStructured({
      prompt: "Give valid schema JSON",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("schema_mismatch");
      expect(result.attempts).toBe(2);
    }
  });

  it("fails immediately with 0 retries and redacted message on 401 auth error", async () => {
    const leakedKey = "AIzaSyLeakedSecretKeyValue987654321";
    const calls: string[] = [];

    const client = createGeminiClient({
      primaryModel: PRIMARY_MODEL,
      fallbackModel: FALLBACK_MODEL,
      baseBackoffMs: 100,
      maxRetries: 2,
      generateFn: (req) => {
        calls.push(req.model);
        const err = makeStatusError(
          401,
          `401 Unauthorized for https://generativelanguage.googleapis.com/v1?key=${leakedKey} using Bearer tok_secret_999`
        );
        err.stack = `Error: ${err.message}\n    at internalAuth (D:\\app\\secret.ts:99:1)`;
        return Promise.reject(err);
      },
    });

    const result = await client.generateStructured({
      prompt: "Auth check",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("auth_error");
      expect(result.attempts).toBe(1);
      expect(result.message).not.toContain(leakedKey);
      expect(result.message).not.toContain("tok_secret_999");
      expect(result.message).not.toContain("internalAuth");
      expect(result.message).toContain("?key=[REDACTED]");
      expect(result.message).toContain("Bearer [REDACTED_TOKEN]");
    }
    expect(calls).toEqual([PRIMARY_MODEL]);
  });

  it("returns classified 'missing_api_key' without throwing when GEMINI_API_KEY is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    process.env.GEMINI_MODEL = PRIMARY_MODEL;

    const client = createGeminiClient();
    const result = await client.generateStructured({
      prompt: "No API key",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("missing_api_key");
      expect(result.attempts).toBe(0);
    }
  });

  it("returns classified failure without throwing when GEMINI_MODEL is missing", async () => {
    process.env.GEMINI_API_KEY = "AIzaSyDummyTestKey123456789";
    delete process.env.GEMINI_MODEL;

    const client = createGeminiClient();
    const result = await client.generateStructured({
      prompt: "No model configured",
      schema: SampleSchema,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unknown_error");
      expect(result.attempts).toBe(0);
    }
  });
});
