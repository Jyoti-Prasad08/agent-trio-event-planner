import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { classifyGeminiError, parseAndValidateJson } from "../../src/lib/llm/geminiError";

interface MockGenerateArgs {
  model: string;
  contents: string;
  config?: {
    thinkingConfig?: { thinkingBudget?: number };
  };
}

const { mockGenerateContent } = vi.hoisted(() => ({
  mockGenerateContent: vi.fn<(args: MockGenerateArgs) => Promise<{ text?: string }>>(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class MockGoogleGenAI {
    models = {
      generateContent: mockGenerateContent,
    };
  },
}));

import { createGeminiClient } from "../../src/lib/llm/gemini";
import { createSdkGenerateFn } from "../../src/lib/llm/geminiConfig";

describe("Gemini SDK config, thinkingConfig fallback, and error classifier", () => {
  afterEach(() => {
    mockGenerateContent.mockReset();
    vi.unstubAllEnvs();
  });

  it("passes thinkingConfig: { thinkingBudget: 0 } by default and retries without it if unsupported", async () => {
    mockGenerateContent
      .mockRejectedValueOnce(new Error("400 INVALID_ARGUMENT: thinkingConfig is not supported"))
      .mockResolvedValueOnce({ text: '{"ok":true}' });

    const fn = createSdkGenerateFn("fake-key");
    const out = await fn({
      model: "legacy-model",
      prompt: "hi",
      systemInstruction: "sys",
      temperature: 0.2,
      maxOutputTokens: 500,
      responseMimeType: "application/json",
      responseJsonSchema: { type: "object" },
      abortSignal: new AbortController().signal,
    });

    expect(out).toBe('{"ok":true}');
    expect(mockGenerateContent).toHaveBeenCalledTimes(2);
    expect(mockGenerateContent.mock.calls[0]?.[0]?.config?.thinkingConfig).toEqual({
      thinkingBudget: 0,
    });
    expect(mockGenerateContent.mock.calls[1]?.[0]?.config?.thinkingConfig).toBeUndefined();
  });

  it("omits thinkingConfig when GEMINI_THINKING_MINIMAL=false and handles undefined text", async () => {
    vi.stubEnv("GEMINI_THINKING_MINIMAL", "false");
    mockGenerateContent.mockResolvedValueOnce({});

    const fn = createSdkGenerateFn("fake-key");
    const out = await fn({
      model: "gemini-model",
      prompt: "hi",
      responseMimeType: "application/json",
      responseJsonSchema: { type: "object" },
      abortSignal: new AbortController().signal,
    });

    expect(out).toBe("");
    expect(mockGenerateContent.mock.calls[0]?.[0]?.config?.thinkingConfig).toBeUndefined();
  });

  it("rethrows non-thinking errors from SDK generateContent", async () => {
    mockGenerateContent.mockRejectedValueOnce(new Error("503 Service Unavailable"));
    const fn = createSdkGenerateFn("fake-key");
    await expect(
      fn({
        model: "gemini-model",
        prompt: "hi",
        responseMimeType: "application/json",
        responseJsonSchema: { type: "object" },
        abortSignal: new AbortController().signal,
      })
    ).rejects.toThrow("503 Service Unavailable");
  });

  it("handles missing GEMINI_MODEL, SDK caching, and abortSignal pre-aborted in createGeminiClient", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    vi.stubEnv("GEMINI_MODEL", "");
    const clientNoModel = createGeminiClient();
    const resNoModel = await clientNoModel.generateStructured({
      prompt: "hi",
      schema: z.object({ a: z.string() }),
    });
    expect(resNoModel.ok).toBe(false);

    vi.stubEnv("GEMINI_MODEL", "mock-primary");
    mockGenerateContent.mockResolvedValue({ text: '{"a":"hello"}' });
    const sdkClient = createGeminiClient();
    const ok1 = await sdkClient.generateStructured({
      prompt: "hi",
      schema: z.object({ a: z.string() }),
    });
    const ok2 = await sdkClient.generateStructured({
      prompt: "hi2",
      schema: z.object({ a: z.string() }),
    });
    expect(ok1.ok && ok1.data.a).toBe("hello");
    expect(ok2.ok && ok2.data.a).toBe("hello");

    const preAborted = new AbortController();
    preAborted.abort(new Error("deadline"));
    const abortedRes = await sdkClient.generateStructured({
      prompt: "hi3",
      schema: z.object({ a: z.string() }),
      abortSignal: preAborted.signal,
    });
    expect(abortedRes.ok).toBe(false);
  });

  it("classifies 401/403/429/network/timeout/unknown errors and parses invalid JSON/schema", () => {
    expect(classifyGeminiError({ status: 401, message: "Unauthorized" }).reason).toBe("auth_error");
    expect(classifyGeminiError({ status: 403, message: "Forbidden" }).reason).toBe("auth_error");
    expect(classifyGeminiError({ status: 503, message: "Service Unavailable" }).reason).toBe(
      "unavailable_503"
    );
    expect(classifyGeminiError({ status: 429, message: "Quota exceeded" }).reason).toBe(
      "rate_limited_429"
    );
    expect(classifyGeminiError({ code: "ETIMEDOUT", message: "Timed out" }).reason).toBe("timeout");
    expect(classifyGeminiError({ message: "429 RESOURCE_EXHAUSTED" }).reason).toBe(
      "rate_limited_429"
    );
    expect(classifyGeminiError({ message: "API_KEY_INVALID" }).reason).toBe("auth_error");
    expect(classifyGeminiError({ cause: { statusCode: 503 }, message: "bad" }).reason).toBe(
      "unavailable_503"
    );
    expect(classifyGeminiError({ cause: { code: "ECONNRESET" }, message: "err" }).reason).toBe(
      "network_error"
    );
    expect(classifyGeminiError(new Error("fetch failed ECONNRESET")).reason).toBe("network_error");
    const timeoutErr = new Error("Aborted");
    timeoutErr.name = "AbortError";
    expect(classifyGeminiError(timeoutErr).reason).toBe("timeout");
    expect(classifyGeminiError("weird string error").reason).toBe("unknown_error");

    const schema = z.object({ count: z.number().int() });
    expect(parseAndValidateJson("{bad", { prompt: "x", schema }).ok).toBe(false);
    expect(parseAndValidateJson("```\n{bad\n```", { prompt: "x", schema }).ok).toBe(false);
    expect(parseAndValidateJson('{"count":"nope"}', { prompt: "x", schema }).ok).toBe(false);
    const fenced = parseAndValidateJson('```json\n{"count":42}\n```', { prompt: "x", schema });
    expect(fenced.ok && fenced.data.count).toBe(42);
  });

  it("handles { text } object response and aborts retry sleep cleanly on abortSignal", async () => {
    let calls = 0;
    const objClient = createGeminiClient({
      apiKey: "k",
      primaryModel: "m",
      baseBackoffMs: 200,
      maxRetries: 2,
      generateFn: () => {
        calls += 1;
        if (calls === 1) return Promise.reject(new Error("503 unavailable"));
        return Promise.resolve({ text: '{"ok":true}' });
      },
    });
    const ok = await objClient.generateStructured({
      prompt: "hi",
      schema: z.object({ ok: z.boolean() }),
    });
    expect(ok.ok && ok.data.ok).toBe(true);

    const abortDuringSleep = new AbortController();
    const slowRetryClient = createGeminiClient({
      apiKey: "k",
      primaryModel: "m",
      baseBackoffMs: 500,
      maxRetries: 2,
      generateFn: () => {
        setTimeout(() => {
          abortDuringSleep.abort(new Error("cancelled"));
        }, 15);
        return Promise.reject(new Error("503 unavailable"));
      },
    });
    const resAborted = await slowRetryClient.generateStructured({
      prompt: "hi",
      schema: z.object({ ok: z.boolean() }),
      abortSignal: abortDuringSleep.signal,
    });
    expect(resAborted.ok).toBe(false);
  });
});
