# Architecture & Engineering Decisions

## 1. Deterministic Verifier as Source of Truth, Untrusted LLM & Citation Firewall
- **Decision:** Treat every LLM output (`Mastermind`, `Workhorse`, `Devil's Advocate`) as untrusted. Run `verifyPlan()` (`src/lib/core/verifier.ts`) deterministically after every draft and rework round, enforce a citation firewall (`applyDevilsAdvocateFirewall()` in `src/lib/agents/devilsAdvocate.ts`) that drops LLM findings referencing nonexistent `targetStepId` or `itemIds`, and merge findings monotonically so LLM output can add findings but can never remove or soften deterministic violations.
- **Rationale:** LLMs frequently miscalculate integer sums, miss subtle schedule overlaps/buffers, or hallucinate non-existent item IDs under adversarial/injection inputs. Separating judgment (LLM) from arithmetic and invariant enforcement (pure code) prevents silent regressions and prompt-injection overrides.

## 2. Server-Side Next.js Route Handler Streaming NDJSON vs. Client-Side BYOK SPA
- **Decision:** Keep `GEMINI_API_KEY` strictly server-side (`process.env.GEMINI_API_KEY`, never `NEXT_PUBLIC_*`) and stream progress events (`stage`, `round`, `violation`, `final`, `error`) over `POST /api/plan` as `application/x-ndjson`.
- **Rationale:** Protects credentials from client bundle/localStorage exposure, allows uniform server-side `16 KB` payload bounds, `Content-Type` enforcement, sliding-window rate limiting, and `redactSecrets()` sanitization, while streaming live round updates to the accessible War Room UI without WebSocket infrastructure.

## 3. Pure Zero-IO `src/lib/core/` with Injectable `today` & `scripts/check-core.mjs`
- **Decision:** Isolate schemas (`Zod v4` + native `z.toJSONSchema()`), Gregorian date math, DAG validation, budget allocation, deterministic verifier, rule explainer, what-if scenarios, and Track A fallback planner inside `src/lib/core/` with zero React, Next.js, Node, DOM, network, `@google/genai`, or `new Date()`/`Date.now()` usage. Enforce this automatically via `npm run check:core` (`scripts/check-core.mjs`) inside `npm run verify`.
- **Rationale:** Makes core business logic 100% deterministic, reproducible across timezones via injectable `today: "YYYY-MM-DD"`, and directly runnable across Node tests, browser UI (`ExplainDrawer`, `PlanTabs` Scenarios), and offline evaluation (`eval/run.ts`).

## 4. Largest-Remainder Integer-Rupee Allocation & Track A Fallback Planner
- **Decision:** Allocate budgets in exact integer rupees via Hamilton's largest-remainder method (`allocateIntegerRupees()` in `src/lib/core/allocator.ts`) and provide a complete deterministic Track A fallback planner (`generateFallbackPlan()` in `src/lib/core/fallbackPlanner.ts`) engaged automatically on simulated outage or unrecoverable LLM failure (429/503/timeout/invalid DAG).
- **Rationale:** Prevents floating-point rounding drift where line items fail to sum cleanly under the cap, and guarantees a compliant, verifiable event plan even during total Gemini API unavailability.

## 5. In-Memory IP Rate Limiter Trade-Off in Serverless Deployments
- **Decision:** Use a bounded in-memory sliding-window per-IP rate limiter (`15 req/min`, max `5,000` tracked IP buckets) in `src/lib/security/rateLimit.ts`.
- **Honest Limitation:** State is stored per Node.js process; in multi-instance or serverless deployments (e.g., Vercel Functions, Cloud Run autoscaling), cold starts reset counters and traffic split across instances is not coordinated. Distributed production deployments should replace or front this with a shared store (e.g., Redis) or edge gateway rate limiting.

## 6. Env-Driven Model Configuration & Prompt Temperature Choices
- **Decision:** Read model IDs strictly from `process.env.GEMINI_MODEL` and `process.env.GEMINI_FALLBACK_MODEL` in `src/lib/llm/gemini.ts` (zero hardcoded model strings in source or UI). Use low, role-calibrated temperatures:
  - **Mastermind:** `0.3` (structured DAG decomposition with low variance)
  - **Workhorse:** `0.4` (practical event copy and schedule/checklist variation within tight schema bounds)
  - **Devil's Advocate:** `0.2` (strict, evidence-quoting adversarial audit with minimal hallucination)
  - **Single-Shot Baseline (`eval/run.ts`):** `0.4` (fair comparison baseline)
- **Rationale:** Allows swapping Gemini models via environment variables without code edits and keeps structured JSON outputs predictable across retries and fallback model transitions.
