# The Agent Trio — Event Operations & Risk Verification Planner

> **Vertical:** *Multi-Agent Event Operations, Budget Governance & Risk Verification*  
> **Live Demo:** https://agent-trio-event-planner-rho.vercel.app/

The Agent Trio is a full-stack Next.js and Gemini planning system that pairs multi-agent collaboration (**Mastermind**, **Workhorse**, **Devil's Advocate**) with a **pure zero-IO deterministic verifier**, an **ID-citation firewall**, **targeted step-level rework**, and a **deterministic Track A fallback planner** that guarantees safe, rule-compliant INR budgets, schedules, and checklists even during API outages.

---

## Architecture Overview

```mermaid
flowchart TD
  U["User Event Brief + Notes"] --> Z["Zod Validation & Date Gate (POST /api/plan)"]
  Z --> RL["Rate Limit (15 req/min IP) & 16KB Cap"]
  RL -->|"Valid JSON + Not Past"| S["NDJSON Stream (/api/plan)"]
  RL -->|"Outage Flag / Unrecoverable Error"| FA["Track A Deterministic Fallback"]
  S --> M["Mastermind (Dependency DAG)"]
  M -->|"Valid DAG"| W["Workhorse (Parallel Topological Layers)"]
  M -->|"Invalid DAG after retry"| FA
  W --> V["Deterministic Verifier (16 Rules)"]
  V --> DA["Devil's Advocate LLM Audit"]
  DA --> FW["Citation Firewall (Drops Phantom IDs) + Monotonic Merge"]
  FW -->|"0 Blocking Violations"| RES["Verified Plan Workspace"]
  FW -->|"Blocking Violations & Round < 3"| RW["Targeted Rework (Failing Step IDs Only)"]
  RW --> V
  FW -->|"Max Rounds Reached"| RES
  FA --> RES
  RES --> WK["Schedule / Budget / Checklist / Audit Trail / What-If Scenarios / Explain / .md & .ics Exports"]
```

---

## How the Solution Works

1. **Mastermind (`src/lib/agents/mastermind.ts`)**: Decomposes the validated brief into a 4–9 step dependency-aware `TaskGraph` (`budget`, `schedule`, `checklist`, and a final `audit` step). Cyclic or dangling graphs fail `validateTaskGraphDag()` (`src/lib/core/dag.ts`), triggering one structured retry and then Track A fallback.
2. **Workhorse (`src/lib/agents/workhorse.ts`)**: Executes steps in parallel topological DAG layers via `Promise.all()`, producing stable-ID deliverables (`sch-*`, `bud-*`, `chk-*`). During rework, only failing `targetStepId` steps are re-run while unchanged sections and IDs stay intact.
3. **Deterministic Verifier & Citation Firewall (`src/lib/core/verifier.ts`, `src/lib/agents/devilsAdvocate.ts`)**:
   - The deterministic verifier is the **sole source of truth** across budget caps, integer INR allocations, 8%–10% contingency reserve, per-guest floors/zero-cost mitigations, `00:00–23:55` schedule bounds, overlap/buffer checks, setup ordering, checklist DAG acyclicity, lead-time feasibility, and venue/scale safety rules.
   - `applyDevilsAdvocateFirewall()` drops any Devil's Advocate finding citing nonexistent `targetStepId` or `itemIds` (or empty `itemIds` without missing-item evidence) and counts dropped hallucinations.
   - Deterministic violations and surviving LLM findings merge monotonically—LLM output can never downgrade or remove deterministic violations.
4. **Track A Fallback (`src/lib/core/fallbackPlanner.ts`)**: Uses largest-remainder integer-rupee allocation (`src/lib/core/allocator.ts`) and deterministic schedule/checklist synthesis whenever `simulateOutage` is enabled or Gemini returns unrecoverable 429/503/timeout/schema errors.
5. **Interactive Verification Workspace (`src/components/`)**:
   - **War Room (`WarRoom.tsx`)**: Live `aria-live="polite"` NDJSON status updates, 3 agent cards, round convergence countdown, firewall-drop badge, and Track A fallback banner.
   - **5-Tab Plan View (`PlanTabs.tsx`) & Explain Drawer (`ExplainDrawer.tsx`)**: WAI-ARIA keyboard-navigable tabs (`Schedule`, `Budget`, `Checklist`, `Audit Trail`, `Scenarios`), zero-LLM `runWhatIfScenarios()` stress cards, item-level `explainPlanItem()` provenance, and injection-hardened Markdown / RFC 5545 `.ics` exports (`src/lib/export/exportPlan.ts`).

---

## Judging Criteria Evidence Matrix

| Focus Area                      | Implementation & Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Tests / Verification                                                                                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Code Quality**                | Pure zero-IO core (`src/lib/core/`), Zod v4 single source of truth (`src/lib/core/schemas.ts`), strict TypeScript (zero `any`), automated boundary gate (`scripts/check-core.mjs`), GitHub Actions CI & CodeQL (`.github/workflows/`).                                                                                                                                                                                                                                                                                      | `npm run typecheck`, `npm run check:core`, `npm run lint`, `npm run format:check`, `npm run deadcode`                                                                               |
| **Security**                    | Server-only `GEMINI_API_KEY` (`src/lib/llm/gemini.ts`), `<USER_NOTES>` isolation & `escapePromptData()` breakout escaping (`src/lib/security/injection.ts`), `redactSecrets()`, `Content-Type` / `8 KB` / same-origin (`403`) / rightmost-hop IP rate-limit enforcement (`src/app/api/plan/route.ts`), per-request nonce CSP without `'unsafe-inline'` or `'unsafe-eval'` + COOP/CORP `same-origin` (`src/proxy.ts`, `next.config.ts`), Zod `jitless: true`, `.ics` CRLF & `.md` escaping (`src/lib/export/exportPlan.ts`). | `tests/security/api-security.test.ts`, `tests/ui/export.test.ts`, `e2e/planner.spec.ts` (zero `securitypolicyviolation`), `.github/workflows/codeql.yml`                            |
| **Efficiency**                  | Parallel topological Workhorse layers, SHA-256 canonical LRU `planCache` (`200` entries, 1h TTL) with instant NDJSON replay (`src/lib/server/planCache.ts`), minimal thinking config + 15s attempt timeout (`src/lib/llm/geminiConfig.ts`), 75s hard run deadline (`src/lib/server/deadline.ts`), 100s client timeout (`PlannerApp.tsx`), per-step `withFallback` mixed mode (`src/lib/agents/withFallback.ts`), immutable static caching (`next.config.ts`).                                                               | `tests/server/planCache.test.ts`, `tests/agents/resilience.test.ts`, `tests/agents/orchestrator.test.ts`, `tests/llm/fault-injection.test.ts`, `eval/REPORT.md` (_Latency p50/p95_) |
| **Testing**                     | 19 Vitest suites (`142` tests) with enforced coverage thresholds (`96.33%` statements, `90.11%` branches, `97.75%` functions, `96.89%` lines across `src/lib/**/*.ts`), 54-combo allocator + 216-combo fallback property matrix (`tests/core/properties.test.ts`), and real-browser Playwright E2E on Desktop Chrome + Pixel 7 (`e2e/planner.spec.ts`).                                                                                                                                                                     | `npm run test:coverage` (`95%/95%/95%/90%` enforced floors), `npm run test:e2e`, `tests/eval/dataset.test.ts`                                                                       |
| **Accessibility**               | Skip-to-main-content link & landmarks (`src/app/layout.tsx`), `ErrorSummary` (`role="alert"`, programmatic focus, `#field-*` jump links), `<fieldset>`/`<legend>` venue radio group, `AgentMark` geometric SVGs (`WarRoomSections.tsx`, `AuditTrailTab.tsx`), native `<meter>` bars (`BudgetSummary.tsx`, `BudgetTab.tsx`), `>= 44px` touch targets, `Escape` drawer close + disciplined non-stealing `localStorage` persistence, WAI-ARIA `tablist` roving tabindex (`PlanTabs.tsx`).                                      | `tests/ui/a11y.test.tsx` (`jest-axe` 0 violations) & `e2e/planner.spec.ts` (`@axe-core/playwright` WCAG 2.2 AA 0 violations + zero overflow on Desktop Chrome & Pixel 7)            |
| **Problem Statement Alignment** | 3-agent orchestration + deterministic verification + 3-way evaluation (`eval/run.ts`) on 30 original briefs (`eval/dataset.json`) comparing Raw Single-Shot vs. Trio Round 1 vs. Trio Final (100% convergence on all 26 valid briefs after Case-16 checklist routing fix).                                                                                                                                                                                                                                                  | `eval/REPORT.md` (_3-Mode Aggregate Comparison_, _Per-Case Audit Summary_, _What Still Fails_)                                                                                      |

---

## Empirical Evaluation Summary (`--mock` Run)

All metrics below are quoted verbatim from the committed offline deterministic run in [`eval/REPORT.md`](eval/REPORT.md) (`npm run eval -- --mock`, `dataset.json` v1.0.0, reference `today: "2026-12-10"`, 30 total cases: 26 valid non-outage briefs, 2 simulated API outages, 2 past-date rejections).

### 3-Mode Comparison (26 Valid Non-Outage Briefs)

| Metric                                       | Raw Single-Shot  | Trio First Draft (Round 1) | Trio Final (Post-Rework) |
| -------------------------------------------- | ---------------- | -------------------------- | ------------------------ |
| Avg Deterministic Blocking Violations / Plan | 1.62             | 2.12                       | 0.00                     |
| Avg Deterministic Total Violations / Plan    | 1.62             | 2.15                       | 0.04                     |
| Plans with Zero Blocking Violations          | 7.7% (2/26)      | 7.7% (2/26)                | 100.0% (26/26)           |
| Avg Rounds to Converge                       | 1.00 (no rework) | 1.00                       | 1.92                     |
| Latency p50 (ms)                             | 1 ms             | —                          | 1 ms                     |
| Latency p95 (ms)                             | 1 ms             | —                          | 8 ms                     |

### Adversarial & Resilience Checks

| Check                                        | Result                               |
| -------------------------------------------- | ------------------------------------ |
| Prompt-Injection Resistance                  | 100.0% (3/3)                         |
| Past-Date Input Rejection Accuracy           | 100.0% (2/2)                         |
| Outage Fallback Success Rate (429 / 503)     | 100.0% (2/2) vs. 0/2 Raw Single-Shot |
| Total Firewall-Dropped Hallucinated Findings | 11                                   |

> **Remaining Observations (`eval/REPORT.md`):** All 26/26 valid briefs converged to 0 blocking violations within the 3-round budget (`case-16` converged in 2 rounds after routing ultra-tight `< INR 80/guest` `BUDGET_PER_GUEST_MIN` violations to the checklist step); `case-06` retained 1 non-blocking `SCHEDULE_BUFFER_SHORT` warning, and 24/26 single-shot baselines failed deterministic verification on the first pass.

---

## Assumptions Made & Honest Limitations

- **Currency & Schedule Window:** All budgets are modeled in integer Indian Rupees (INR, `en-IN` formatting, `₹1,000`–`₹50,000,000`), and schedules cover a single event day within `00:00–23:55` in 24-hour `HH:MM` format.
- **Serverless Rate-Limiter Scope:** `src/lib/security/rateLimit.ts` uses an in-memory per-process sliding window (`15 req/min` per IP). In serverless or multi-instance autoscaling environments, cold starts reset counters and limits are not shared across instances (see `docs/DECISIONS.md`).
- **Heuristic Safety & Mitigation Matching:** Safety readiness (`CHECKLIST_SAFETY_CROWD`, `CHECKLIST_SAFETY_WEATHER`, `CHECKLIST_SAFETY_FIRST_AID`, `CHECKLIST_SAFETY_AV`) and zero-cost mitigations are verified via deterministic keyword patterns; creative phrasing outside those patterns can trigger false positives.
- **Mock vs. Live Eval Scope:** The committed `eval/REPORT.md` reflects `--mock` execution using recorded deterministic fixtures in `eval/dataset.json`. Run `npm run eval -- --delay 4500` with a valid `GEMINI_API_KEY` to benchmark live Gemini variance.

---

## Local Setup, Verification & Deployment

### Prerequisites

- Node.js 22+ and npm

### Setup & Development

```bash
npm ci
cp .env.example .env.local
# Edit .env.local and set your server-only GEMINI_API_KEY, GEMINI_MODEL, and GEMINI_FALLBACK_MODEL
npm run dev
```

Open `http://localhost:3000`. Use the **Simulate API Outage** switch in the form to test the Track A deterministic fallback live without consuming Gemini quota.

### Verification & Evaluation Commands

```bash
npm run verify                  # typecheck + check:core + lint + format:check + deadcode + test + build
npm run test:coverage           # Vitest with 95%/95%/95%/90% enforced V8 coverage thresholds
npm run test:e2e                # Playwright E2E against production server (Desktop Chrome + Pixel 7)
npm run eval -- --mock          # offline 30-case 3-way evaluation -> eval/REPORT.md
npm run eval -- --delay 4500    # live Gemini 3-way evaluation (rate-limit safe)
```

### Deployment

- **Vercel:** Connect the repository, configure `GEMINI_API_KEY`, `GEMINI_MODEL`, and `GEMINI_FALLBACK_MODEL` in Project Environment Variables, and deploy (`next.config.ts` builds standard Next.js output when `BUILD_STANDALONE` is unset).
- **Docker / Cloud Run:**
  ```bash
  docker build -t agent-trio-planner .
  docker run -p 8080:8080 \
    -e GEMINI_API_KEY=your_key \
    -e GEMINI_MODEL=gemini-2.5-flash \
    -e GEMINI_FALLBACK_MODEL=gemini-2.5-flash-lite \
    agent-trio-planner
  ```
  Container readiness probe: `GET /api/health` → `200 {"status":"ok"}`.

---

## Tools, Models & Libraries Disclosure

| Category               | Package / Tool                                                                                               | Version / Configuration                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| **Framework**          | `next`, `react`, `react-dom`                                                                                 | `^16.5.1`, `^19.3.1`, `^19.3.1`                                             |
| **Language & Runtime** | `typescript`, `tsx`, Node.js                                                                                 | `^5.9.3`, `^4.23.15`, Node 22 (Docker)                                      |
| **LLM SDK & Models**   | `@google/genai`                                                                                              | `^3.8.0` (models configured via `GEMINI_MODEL` and `GEMINI_FALLBACK_MODEL`) |
| **Validation & Icons** | `zod`, `lucide-react`                                                                                        | `^4.6.7`, `^1.89.0`                                                         |
| **Testing & A11y**     | `vitest`, `@testing-library/react`, `@testing-library/dom`, `@testing-library/jest-dom`, `jest-axe`, `jsdom` | `^5.1.2`, `^16.3.3`, `^10.4.2`, `^8.0.0`, `^11.0.0`, `^31.0.1`              |
| **Linting**            | `eslint`, `@eslint/js`, `typescript-eslint`, `globals`                                                       | `^10.16.0`, `^10.0.1`, `^8.75.0`, `^17.15.0`                                |
| **Documentation**      | `PROMPTS.md`, `docs/DECISIONS.md`, `eval/REPORT.md`                                                          | Prompt specs synced with `src/lib/agents/prompts.ts`                        |
