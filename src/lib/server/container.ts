import { createGeminiTeam } from "../agents/geminiTeam";
import type { AgentTeamPort } from "../agents/port";
import { createRulesTeam } from "../agents/rulesTeam";
import { withFallback } from "../agents/withFallback";
import { createGeminiClient } from "../llm/gemini";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../llm/types";
import {
  DEFAULT_RATE_LIMIT_MAX_REQUESTS,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  type SlidingWindowRateLimiter,
  defaultPlanRateLimiter,
  extractClientIp,
} from "../security/rateLimit";
import { type PlanCache, defaultPlanCache } from "./planCache";

interface ServerConfig {
  readonly geminiModel: string;
  readonly geminiFallbackModel: string;
  readonly hasGeminiApiKey: boolean;
  readonly rateLimitMaxRequests: number;
  readonly rateLimitWindowMs: number;
}

export interface ServerContainer {
  readonly config: ServerConfig;
  readonly rateLimiter: SlidingWindowRateLimiter;
  readonly planCache: PlanCache;
  readonly extractClientIp: (request: Request) => string;
  readonly geminiClient: LlmClient;
  readonly geminiTeam: AgentTeamPort;
  readonly rulesTeam: AgentTeamPort;
}

function readServerConfig(): ServerConfig {
  return {
    geminiModel: process.env.GEMINI_MODEL?.trim() ?? "",
    geminiFallbackModel: process.env.GEMINI_FALLBACK_MODEL?.trim() ?? "",
    hasGeminiApiKey: (process.env.GEMINI_API_KEY?.trim().length ?? 0) > 0,
    rateLimitMaxRequests: DEFAULT_RATE_LIMIT_MAX_REQUESTS,
    rateLimitWindowMs: DEFAULT_RATE_LIMIT_WINDOW_MS,
  };
}

function createLazyGeminiClient(): LlmClient {
  let cachedClient: LlmClient | undefined;
  return {
    generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
      cachedClient ??= createGeminiClient();
      return cachedClient.generateStructured(params);
    },
  };
}

let cachedContainer: ServerContainer | undefined;

/**
 * Resets the cached server container singleton (primarily for test isolation).
 */
export function resetServerContainer(): void {
  cachedContainer = undefined;
}

/**
 * Single server composition root wiring env config, rate limiter,
 * Gemini client, and AgentTeamPort adapters once per server process.
 */
export function getServerContainer(): ServerContainer {
  if (cachedContainer !== undefined) {
    return cachedContainer;
  }

  const config = readServerConfig();
  const geminiClient = createLazyGeminiClient();
  const rulesTeam = createRulesTeam();
  const geminiTeam = withFallback(createGeminiTeam(geminiClient), rulesTeam);

  cachedContainer = {
    config,
    rateLimiter: defaultPlanRateLimiter,
    planCache: defaultPlanCache,
    extractClientIp,
    geminiClient,
    geminiTeam,
    rulesTeam,
  };

  return cachedContainer;
}
