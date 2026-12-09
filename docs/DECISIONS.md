# Architecture & Engineering Decisions

## 1. Deterministic Verifier as Source of Truth, Untrusted LLM & Citation Firewall

- **Decision:** Treat every LLM output (`Mastermind`, `Workhorse`, `Devil's Advocate`) as untrusted. Run `verifyPlan()` (`src/lib/core/verifier.ts`) deterministically after every draft and rework round, enforce a citation firewall (`applyDevilsAdvocateFirewall()` in `src/lib/agents/devilsAdvocate.ts`) that drops LLM findings referencing nonexistent `targetStepId` or `itemIds`, and merge findings monotonically so LLM output can add findings but can never remove or soften deterministic violations.
- **Rationale:** LLMs frequently miscalculate integer sums, miss subtle schedule overlaps/buffers, or hallucinate non-existent item IDs under adversarial/injection inputs. Separating judgment (LLM) from arithmetic and invariant enforcement (pure code) prevents silent regressions and prompt-injection overrides.

## 2. Server-Side Next.js Route Handler Streaming NDJSON vs. Client-Side BYOK SPA

- **Decision:** Keep `GEMINI_API_KEY` strictly server-side (`process.env.GEMINI_API_KEY`, never `NEXT_PUBLIC_*`) and stream progress events (`stage`, `round`, `violation`, `final`, `error`) over `POST /api/plan` as `application/x-ndjson`. Enforce strict zero-`'unsafe-inline'` / zero-`'unsafe-eval'` CSP in production via per-request cryptographic nonces in `src/proxy.ts` (with Zod `z.config({ jitless: true })` and zero inline `style={{ ... }}` attributes), COOP/CORP `same-origin` headers, and explicit same-origin validation (`validateSameOrigin()` in `src/lib/security/origin.ts`, supporting `ALLOWED_ORIGIN` override).
- **Rationale:** Protects credentials from client bundle/localStorage exposure, allows uniform server-side `8 KB` (`8,192` bytes) payload bounds, `415` `Content-Type` enforcement, `403` cross-origin rejection, sliding-window rate limiting, and `redactSecrets()` sanitization, while streaming live round updates to the accessible War Room UI without WebSocket infrastructure.

## 3. Pure Zero-IO `src/lib/core/` with Injectable `today` & `scripts/check-core.mjs`

- **Decision:** Isolate schemas (`Zod v4` + native `z.toJSONSchema()`), Gregorian date math, DAG validation, budget allocation, deterministic verifier, rule explainer, what-if scenarios, and Track A fallback planner inside `src/lib/core/` with zero React, Next.js, Node, DOM, network, `@google/genai`, or `new Date()`/`Date.now()` usage. Enforce this automatically via `npm run check:core` (`scripts/check-core.mjs`) inside `npm run verify`.
- **Rationale:** Makes core business logic 100% deterministic, reproducible across timezones via injectable `today: "YYYY-MM-DD"`, and directly runnable across Node tests, browser UI (`ExplainDrawer`, `PlanTabs` Scenarios), and offline evaluation (`eval/run.ts`).

## 4. Largest-Remainder Integer-Rupee Allocation & Track A Fallback Planner

- **Decision:** Allocate budgets in exact integer rupees via Hamilton's largest-remainder method (`allocateIntegerRupees()` in `src/lib/core/allocator.ts`) and provide a complete deterministic Track A fallback planner (`generateFallbackPlan()` in `src/lib/core/fallbackPlanner.ts`) engaged automatically on simulated outage or unrecoverable LLM failure (429/503/timeout/invalid DAG).
- **Rationale:** Prevents floating-point rounding drift where line items fail to sum cleanly under the cap, and guarantees a compliant, verifiable event plan even during total Gemini API unavailability.

## 5. Spoof-Resistant IP Rate Limiter & Serverless Memory Trade-Off

- **Decision:** Use a bounded in-memory sliding-window per-IP rate limiter (`15 req/min`, max `5,000` tracked IP buckets) in `src/lib/security/rateLimit.ts`.
- **Proxy-Hop Trust Model (`extractClientIp()`):** Parse `X-Forwarded-For` into trimmed non-empty hops and take the **last** proxy-appended hop (`hops.at(-1)`) rather than `hops[0]`, falling back to `X-Real-IP` and then `"unknown"`. Because clients can prepend arbitrary spoofed values to `X-Forwarded-For` (e.g., `1.2.3.4, <real-client-ip>`), trusting `hops[0]` lets an attacker rotate fake IPs to bypass the 15 req/min cap, whereas a single trusted reverse proxy appends the real socket IP at the end. Deployments behind multiple trusted proxies (e.g., CDN -> load balancer -> app) should configure trusted hop-count stripping at the edge or read the platform-verified client header.
- **Honest Limitation:** State is stored per Node.js process; in multi-instance or serverless deployments (e.g., Vercel Functions, Cloud Run autoscaling), cold starts reset counters and traffic split across instances is not coordinated. Distributed production deployments should replace or front this with a shared store (e.g., Redis) or edge gateway rate limiting.

## 6. Env-Driven Model Configuration & Prompt Temperature Choices

- **Decision:** Read model IDs strictly from `process.env.GEMINI_MODEL` and `process.env.GEMINI_FALLBACK_MODEL` in `src/lib/llm/gemini.ts` (zero hardcoded model strings in source or UI). Use low, role-calibrated temperatures:
  - **Mastermind:** `0.3` (structured DAG decomposition with low variance)
  - **Workhorse:** `0.4` (practical event copy and schedule/checklist variation within tight schema bounds)
  - **Devil's Advocate:** `0.2` (strict, evidence-quoting adversarial audit with minimal hallucination)
  - **Single-Shot Baseline (`eval/run.ts`):** `0.4` (fair comparison baseline)
- **Rationale:** Allows swapping Gemini models via environment variables without code edits and keeps structured JSON outputs predictable across retries and fallback model transitions.

## 7. Shared Rules Catalog, Ports-and-Adapters Composition Root, IST Clock & Quality Gates (U1)

- **Decision:**
  - Consolidate all domain constants, archetype floors, contingency/crowd/schedule bounds, and regex patterns into pure zero-IO `src/lib/core/rulesCatalog.ts`, consumed across `verifier/`, `explain/`, `fallback/`, `allocator.ts`, `scenarios.ts`, `schemas.ts`, and the UI `AssumptionsGuide`.
  - Compute server dates in IST (`Asia/Kolkata`) via `src/lib/server/clock.ts` (`getTodayIstIso()`) while keeping `src/lib/core/` strictly injectable with `today: string`.
  - Introduce `AgentTeamPort` (`src/lib/agents/port.ts`) implemented by `geminiTeam` and `rulesTeam` (Track A), wired together with env config and rate limiting inside a single server composition root (`src/lib/server/container.ts`).
  - Enforce `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`, `typescript-eslint` strict/stylistic type-checked rules, SonarJS (`cognitive-complexity <= 15`), `jsx-a11y` strict, `react-hooks`, Prettier, Knip dead-code checks, and strict file/function complexity limits (`complexity <= 8`, `max-depth <= 3`, `max-params <= 3`, `max-lines <= 200`, `max-lines-per-function <= 30` / `60` for `.tsx`).
- **Rationale:** Eliminates rule drift between verifier, explainer, fallback planner, and UI documentation; prevents UTC/IST day-boundary mismatches on Indian event dates; decouples orchestration from specific LLM/rules backends; and keeps modules small, strictly typed, and maintainable.

## 8. WCAG 2.2 AA Polish, Coverage Floors, Property Tests & Real-Browser E2E (U4)

- **Decision:**
  - Provide a focusable `role="alert"` `ErrorSummary` with `#field-*` jump links, `<fieldset>`/`<legend>` venue radios, geometric `AgentMark` SVGs alongside text labels, native `<meter>` category bars, `>= 44px` touch targets, `Escape` drawer close with focus restoration, and non-focus-stealing `localStorage` persistence.
  - Enforce V8 coverage thresholds (`95%` lines/functions/statements, `90%` branches) in `vitest.config.ts` alongside 54-combination allocator/rebalance and 216-combination fallback planner property-style tests (`tests/core/properties.test.ts`).
  - Gate `main` via GitHub Actions CI (`.github/workflows/ci.yml`), CodeQL static analysis (`.github/workflows/codeql.yml`), and real-browser Playwright + `@axe-core/playwright` E2E tests across Desktop Chrome and Pixel 7 (`e2e/planner.spec.ts`).
- **Rationale:** Verifies live production CSP nonces, keyboard-only navigation, mobile responsiveness, and WCAG 2.2 AA compliance against the real `next start` server rather than relying solely on jsdom mocks.
