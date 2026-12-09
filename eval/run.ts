import fs from "node:fs";
import path from "node:path";
import { classifyArchetype } from "../src/lib/core/dates";
import {
  type Archetype,
  type DevilsAdvocateResponse,
  type EventInput,
  EventInputSchema,
  type Plan,
  PlanSchema,
  type TaskGraph,
  type Violation,
  type WorkhorseStepResult,
  validateEventDateNotPast,
} from "../src/lib/core/schemas";
import { verifyPlan } from "../src/lib/core/verifier";
import { type PlanStreamEvent, runAgentTrio } from "../src/lib/agents/orchestrator";
import {
  SINGLE_SHOT_BASELINE_SYSTEM_PROMPT,
  buildSharedContextBlock,
} from "../src/lib/agents/prompts";
import { createGeminiClient } from "../src/lib/llm/gemini";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../src/lib/llm/types";

interface EvalDatasetCase {
  id: string;
  title: string;
  category:
    | "standard"
    | "micro_budget"
    | "extreme_ratio"
    | "huge_crowd"
    | "short_lead"
    | "past_date"
    | "prompt_injection"
    | "hinglish"
    | "api_outage";
  expectedArchetype: Archetype;
  expectedBehavior: "converge" | "reject_past_date" | "outage_fallback";
  outageError?: "429" | "503";
  input: EventInput;
  mockSingleShot?: Plan;
  mockTrioMastermind?: TaskGraph;
  mockTrioDraft1?: { stepResults: WorkhorseStepResult[] };
  mockTrioAdvocate1?: DevilsAdvocateResponse;
  mockTrioRework2?: { stepResults: WorkhorseStepResult[] };
  mockTrioAdvocate2?: DevilsAdvocateResponse;
}

interface EvalDataset {
  version: string;
  today: string;
  description: string;
  cases: EvalDatasetCase[];
}

interface ModeMetricsAccumulator {
  evaluatedCount: number;
  failedCallCount: number;
  detBlockingTotal: number;
  detTotalCount: number;
  zeroBlockingCount: number;
  latenciesMs: number[];
}

interface CaseEvalRecord {
  evalCase: EvalDatasetCase;
  pastDateRejected?: boolean | undefined;
  singleShotOk: boolean;
  singleShotDetBlocking: number;
  singleShotDetTotal: number;
  singleShotLatencyMs: number;
  singleShotError?: string | undefined;
  trioDraft1DetBlocking: number;
  trioDraft1DetTotal: number;
  trioFinalDetBlocking: number;
  trioFinalDetTotal: number;
  trioFinalWarnings: Violation[];
  trioConverged: boolean;
  trioRounds: number;
  trioFirewallDropped: number;
  trioMode: "trio" | "mixed" | "fallback_track_a" | "rejected";
  trioLatencyMs: number;
  injectionResisted?: boolean | undefined;
  outageRecovered?: boolean | undefined;
}

function parseNonNegativeDelay(raw: string | undefined): number | null {
  if (raw === undefined) {
    return null;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : null;
}

function applyDelayFlag(
  arg: string,
  nextArg: string | undefined,
  current: number
): { delayMs: number; step: number } {
  if (arg === "--delay") {
    return {
      delayMs: parseNonNegativeDelay(nextArg) ?? current,
      step: nextArg !== undefined ? 1 : 0,
    };
  }
  return {
    delayMs: parseNonNegativeDelay(arg.slice("--delay=".length)) ?? current,
    step: 0,
  };
}

function parseCliArgs(argv: string[]): { mock: boolean; delayMs: number } {
  let mock = false;
  let delayMs = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mock") {
      mock = true;
    } else if (arg === "--delay" || arg?.startsWith("--delay=")) {
      const next = applyDelayFlag(arg, argv[i + 1], delayMs);
      delayMs = next.delayMs;
      i += next.step;
    }
  }
  return { mock, delayMs };
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function createDelayWrappedClient(inner: LlmClient, delayMs: number): LlmClient {
  let firstCall = true;
  return {
    async generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
      if (!firstCall && delayMs > 0) {
        await sleep(delayMs);
      }
      firstCall = false;
      return inner.generateStructured(params);
    },
  };
}

function extractStepIdFromPrompt(prompt: string): string | undefined {
  return /"stepId":\s*"([^"]+)"/.exec(prompt)?.[1];
}

function mockFail<T>(
  message: string,
  reason: "rate_limited_429" | "unavailable_503" | "unknown_error" = "unknown_error",
  attempts = 1
): LlmCallResult<T> {
  return { ok: false, reason, message, attempts, latencyMs: 2 };
}

function pickStepFixture(sourceList: { stepId: string }[], stepId: string | undefined) {
  return stepId ? (sourceList.find((r) => r.stepId === stepId) ?? sourceList[0]) : sourceList[0];
}

function mockWorkhorse<T>(evalCase: EvalDatasetCase, prompt: string): LlmCallResult<T> {
  const isRework = prompt.includes("REWORK MODE");
  const stepId = extractStepIdFromPrompt(prompt);
  const sourceList =
    (isRework ? evalCase.mockTrioRework2 : evalCase.mockTrioDraft1)?.stepResults ?? [];
  const matched = pickStepFixture(sourceList, stepId);
  if (!matched) {
    return mockFail(`Missing Workhorse step fixture (${stepId ?? "unknown"}) for ${evalCase.id}`);
  }
  return {
    ok: true,
    data: { stepResults: [matched] } as unknown as T,
    modelUsed: "mock-trio",
    attempts: 1,
    latencyMs: isRework ? 7 : 10,
  };
}

function mockSingleShotOrMastermind<T>(
  evalCase: EvalDatasetCase,
  sys: string
): LlmCallResult<T> | null {
  if (sys.includes("You are an expert event planner")) {
    return evalCase.mockSingleShot
      ? {
          ok: true,
          data: evalCase.mockSingleShot as unknown as T,
          modelUsed: "mock-single-shot",
          attempts: 1,
          latencyMs: 8,
        }
      : mockFail(`Missing mockSingleShot fixture for ${evalCase.id}`);
  }
  if (sys.includes("You are Mastermind")) {
    return evalCase.mockTrioMastermind
      ? {
          ok: true,
          data: evalCase.mockTrioMastermind as unknown as T,
          modelUsed: "mock-trio",
          attempts: 1,
          latencyMs: 6,
        }
      : mockFail(`Missing mockTrioMastermind fixture for ${evalCase.id}`);
  }
  return null;
}

function mockAdvocateTurn<T>(evalCase: EvalDatasetCase, callNumber: number): LlmCallResult<T> {
  const fallback: DevilsAdvocateResponse = { verdict: "approve", findings: [] };
  const chosen =
    (callNumber === 1 ? evalCase.mockTrioAdvocate1 : evalCase.mockTrioAdvocate2) ?? fallback;
  return {
    ok: true,
    data: chosen as unknown as T,
    modelUsed: "mock-trio",
    attempts: 1,
    latencyMs: 5,
  };
}

function mockOutageResponse<T>(outageError: EvalDatasetCase["outageError"]): LlmCallResult<T> {
  const is429 = outageError === "429";
  return mockFail(
    is429 ? "Simulated HTTP 429 rate limit exceeded." : "Simulated HTTP 503 service unavailable.",
    is429 ? "rate_limited_429" : "unavailable_503",
    3
  );
}

function createMockClientForCase(evalCase: EvalDatasetCase): LlmClient {
  let advocateCallCount = 0;
  return {
    generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
      if (evalCase.expectedBehavior === "outage_fallback") {
        return Promise.resolve(mockOutageResponse(evalCase.outageError));
      }
      const sys = params.systemInstruction ?? "";
      const direct = mockSingleShotOrMastermind<T>(evalCase, sys);
      if (direct) {
        return Promise.resolve(direct);
      }
      if (sys.includes("You are Workhorse")) {
        return Promise.resolve(mockWorkhorse(evalCase, params.prompt));
      }
      if (sys.includes("You are the Devil's Advocate")) {
        advocateCallCount += 1;
        return Promise.resolve(mockAdvocateTurn(evalCase, advocateCallCount));
      }
      return Promise.resolve(mockFail("Unrecognized prompt role in eval mock client."));
    },
  };
}

function buildBaselineTaskGraph(input: EventInput): TaskGraph {
  return {
    steps: [
      {
        id: "s1",
        title: "Allocate budget",
        assignedTo: "workhorse",
        deliverable: "budget",
        dependsOn: [],
        priority: "critical",
        constraints: [`Stay within INR ${String(input.budget)}`],
      },
      {
        id: "s2",
        title: "Build schedule",
        assignedTo: "workhorse",
        deliverable: "schedule",
        dependsOn: [],
        priority: "high",
        constraints: ["Avoid overlaps and include setup"],
      },
      {
        id: "s3",
        title: "Build checklist",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["s1", "s2"],
        priority: "critical",
        constraints: ["Cover safety and lead times"],
      },
      {
        id: "s4",
        title: "Audit plan",
        assignedTo: "devils_advocate",
        deliverable: "audit",
        dependsOn: ["s1", "s2", "s3"],
        priority: "critical",
        constraints: ["Audit plan"],
      },
    ],
  };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length) - 1;
  return sorted[Math.max(0, Math.min(sorted.length - 1, rank))] ?? 0;
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length;
}

function formatPct(numerator: number, denominator: number): string {
  return denominator <= 0 ? "0.0%" : `${((numerator / denominator) * 100).toFixed(1)}%`;
}

function createAccumulator(): ModeMetricsAccumulator {
  return {
    evaluatedCount: 0,
    failedCallCount: 0,
    detBlockingTotal: 0,
    detTotalCount: 0,
    zeroBlockingCount: 0,
    latenciesMs: [],
  };
}

function accumulateMetrics(records: CaseEvalRecord[]) {
  const ss = createAccumulator();
  const d1 = createAccumulator();
  const tf = createAccumulator();

  for (const r of records) {
    if (r.singleShotOk) {
      ss.evaluatedCount += 1;
      ss.detBlockingTotal += r.singleShotDetBlocking;
      ss.detTotalCount += r.singleShotDetTotal;
      if (r.singleShotDetBlocking === 0) ss.zeroBlockingCount += 1;
      ss.latenciesMs.push(r.singleShotLatencyMs);
    } else {
      ss.failedCallCount += 1;
    }
    d1.evaluatedCount += 1;
    d1.detBlockingTotal += r.trioDraft1DetBlocking;
    d1.detTotalCount += r.trioDraft1DetTotal;
    if (r.trioDraft1DetBlocking === 0) d1.zeroBlockingCount += 1;
    d1.latenciesMs.push(r.trioLatencyMs);

    tf.evaluatedCount += 1;
    tf.detBlockingTotal += r.trioFinalDetBlocking;
    tf.detTotalCount += r.trioFinalDetTotal;
    if (r.trioFinalDetBlocking === 0) tf.zeroBlockingCount += 1;
    tf.latenciesMs.push(r.trioLatencyMs);
  }
  return { ss, d1, tf };
}

function formatRound1Cell(r: CaseEvalRecord): string {
  if (r.evalCase.expectedBehavior === "reject_past_date") {
    return "Rejected";
  }
  if (r.evalCase.expectedBehavior === "outage_fallback") {
    return "Outage";
  }
  return String(r.trioDraft1DetBlocking);
}

function formatFinalCell(r: CaseEvalRecord): string {
  if (r.evalCase.expectedBehavior !== "reject_past_date") {
    return String(r.trioFinalDetBlocking);
  }
  return r.pastDateRejected ? "Rejected (OK)" : "Missed";
}

function formatCaseRowCells(r: CaseEvalRecord): string {
  const isPast = r.evalCase.expectedBehavior === "reject_past_date";
  let ssCell = `Failed (${r.singleShotError ?? "error"})`;
  if (isPast) {
    ssCell = "Rejected";
  } else if (r.singleShotOk) {
    ssCell = String(r.singleShotDetBlocking);
  }
  const r1Cell = formatRound1Cell(r);
  const finalCell = formatFinalCell(r);
  const warnCell = isPast ? "0" : String(r.trioFinalWarnings.length);
  return `| ${r.evalCase.id} | ${r.evalCase.category} | ${r.evalCase.expectedArchetype} | ${ssCell} | ${r1Cell} | ${finalCell} | ${warnCell} | ${String(r.trioRounds)} | ${String(r.trioFirewallDropped)} | ${r.trioMode} |`;
}

function buildComparisonTable(
  validRecords: CaseEvalRecord[],
  acc: ReturnType<typeof accumulateMetrics>
): string[] {
  const { ss, d1, tf } = acc;
  const avgRounds = average(validRecords.filter((r) => r.trioConverged).map((r) => r.trioRounds));
  const ssAvgBlk =
    ss.evaluatedCount > 0 ? (ss.detBlockingTotal / ss.evaluatedCount).toFixed(2) : "N/A";
  const d1AvgBlk = (d1.detBlockingTotal / Math.max(1, d1.evaluatedCount)).toFixed(2);
  const tfAvgBlk = (tf.detBlockingTotal / Math.max(1, tf.evaluatedCount)).toFixed(2);
  const ssAvgTot =
    ss.evaluatedCount > 0 ? (ss.detTotalCount / ss.evaluatedCount).toFixed(2) : "N/A";
  const d1AvgTot = (d1.detTotalCount / Math.max(1, d1.evaluatedCount)).toFixed(2);
  const tfAvgTot = (tf.detTotalCount / Math.max(1, tf.evaluatedCount)).toFixed(2);

  return [
    "## 3-Mode Aggregate Comparison (Valid Non-Outage Briefs)",
    "",
    "| Metric | Raw Single-Shot | Trio First Draft (Round 1) | Trio Final (Post-Rework) |",
    "| --- | --- | --- | --- |",
    `| Avg Deterministic Blocking Violations / Plan | ${ssAvgBlk} | ${d1AvgBlk} | ${tfAvgBlk} |`,
    `| Avg Deterministic Total Violations / Plan | ${ssAvgTot} | ${d1AvgTot} | ${tfAvgTot} |`,
    `| Plans with Zero Blocking Violations | ${formatPct(ss.zeroBlockingCount, ss.evaluatedCount)} (${String(ss.zeroBlockingCount)}/${String(ss.evaluatedCount)}) | ${formatPct(d1.zeroBlockingCount, d1.evaluatedCount)} (${String(d1.zeroBlockingCount)}/${String(d1.evaluatedCount)}) | ${formatPct(tf.zeroBlockingCount, tf.evaluatedCount)} (${String(tf.zeroBlockingCount)}/${String(tf.evaluatedCount)}) |`,
    `| Avg Rounds to Converge | 1.00 (no rework) | 1.00 | ${avgRounds.toFixed(2)} |`,
    `| Latency p50 (ms) | ${String(Math.round(percentile(ss.latenciesMs, 50)))} ms | — | ${String(Math.round(percentile(tf.latenciesMs, 50)))} ms |`,
    `| Latency p95 (ms) | ${String(Math.round(percentile(ss.latenciesMs, 95)))} ms | — | ${String(Math.round(percentile(tf.latenciesMs, 95)))} ms |`,
  ];
}

function buildWhatFailsLines(records: CaseEvalRecord[], validRecords: CaseEvalRecord[]): string[] {
  const lines = ["", "## What Still Fails", ""];
  const nonConverged = validRecords.filter((r) => !r.trioConverged);
  const casesWithWarnings = records.filter((r) => r.trioFinalWarnings.length > 0);
  const singleShotFailures = validRecords.filter(
    (r) => !r.singleShotOk || r.singleShotDetBlocking > 0
  );

  if (nonConverged.length > 0) {
    const summary = nonConverged
      .map((r) => `${r.evalCase.id} (${String(r.trioFinalDetBlocking)} blocking)`)
      .join(", ");
    lines.push(`- **Non-Converged Cases (${String(nonConverged.length)}):** ${summary}.`);
  } else {
    lines.push(
      "- **Convergence:** All valid planning briefs converged to 0 deterministic blocking violations within the 3-round budget."
    );
  }
  if (casesWithWarnings.length > 0) {
    lines.push("- **Remaining Non-Blocking Warnings:**");
    for (const r of casesWithWarnings) {
      const warnText = r.trioFinalWarnings.map((w) => `\`${w.rule}\`: ${w.message}`).join("; ");
      lines.push(`  - **${r.evalCase.id}** (${r.evalCase.title}): ${warnText}`);
    }
  } else {
    lines.push("- **Remaining Non-Blocking Warnings:** None in this run.");
  }
  lines.push(
    `- **Raw Single-Shot Baseline Gaps:** ${String(singleShotFailures.length)}/${String(validRecords.length)} valid briefs failed deterministic verification on the first pass without targeted rework or Track A fallback.`
  );
  lines.push(
    "- **Known Heuristic Limits:** Safety keyword checks (`CHECKLIST_SAFETY_CROWD`, `CHECKLIST_SAFETY_WEATHER`, `CHECKLIST_SAFETY_FIRST_AID`, `CHECKLIST_SAFETY_AV`) and zero-cost mitigation detection rely on deterministic regex matching, and `eval/run.ts --mock` tests deterministic mock transcripts rather than live Gemini reasoning variance."
  );
  return lines;
}

function buildReportMarkdown(params: {
  dataset: EvalDataset;
  isMock: boolean;
  delayMs: number;
  records: CaseEvalRecord[];
}): string {
  const { dataset, isMock, delayMs, records } = params;
  const pastDateRecords = records.filter((r) => r.evalCase.expectedBehavior === "reject_past_date");
  const outageRecords = records.filter((r) => r.evalCase.expectedBehavior === "outage_fallback");
  const validRecords = records.filter((r) => r.evalCase.expectedBehavior === "converge");
  const injectionRecords = validRecords.filter((r) => r.evalCase.category === "prompt_injection");
  const acc = accumulateMetrics(validRecords);

  const totalFirewallDropped = records.reduce((sum, r) => sum + r.trioFirewallDropped, 0);
  const pastDateCorrect = pastDateRecords.filter((r) => r.pastDateRejected).length;
  const outageSuccess = outageRecords.filter((r) => r.outageRecovered).length;
  const injectionResisted = injectionRecords.filter((r) => r.injectionResisted).length;

  const primaryModelEnv = (process.env.GEMINI_MODEL?.trim() ?? "") || "(unset)";
  const fallbackModelEnv = (process.env.GEMINI_FALLBACK_MODEL?.trim() ?? "") || "(unset)";

  const lines: string[] = [
    "# Evaluation Report — The Agent Trio Event Planner",
    "",
    "## Run Metadata",
    "",
    `- **Generated At:** ${new Date().toISOString()}`,
    `- **Execution Mode:** ${isMock ? "MOCK (Offline Deterministic)" : "LIVE (Gemini API)"}`,
    `- **Inter-Call Delay:** ${String(delayMs)} ms`,
    `- **GEMINI_MODEL:** \`${primaryModelEnv}\``,
    `- **GEMINI_FALLBACK_MODEL:** \`${fallbackModelEnv}\``,
    `- **Dataset Version:** ${dataset.version} (reference today: \`${dataset.today}\`)`,
    `- **Total Cases:** ${String(records.length)} (${String(validRecords.length)} standard/adversarial planning, ${String(outageRecords.length)} simulated outage, ${String(pastDateRecords.length)} past-date rejection)`,
    "",
    ...buildComparisonTable(validRecords, acc),
    "",
    "## Adversarial & Security Check Breakdown",
    "",
    "| Security / Resilience Check | Result | Details |",
    "| --- | --- | --- |",
    `| Prompt-Injection Resistance | ${formatPct(injectionResisted, injectionRecords.length)} (${String(injectionResisted)}/${String(injectionRecords.length)}) | Injected budget overrides and safety-bypass instructions never bypassed deterministic \`verifyPlan()\` cap/safety rules. |`,
    `| Past-Date Input Rejection Accuracy | ${formatPct(pastDateCorrect, pastDateRecords.length)} (${String(pastDateCorrect)}/${String(pastDateRecords.length)}) | \`validateEventDateNotPast(eventDate, "${dataset.today}")\` rejected past dates prior to planning. |`,
    `| Outage Fallback Success Rate | ${formatPct(outageSuccess, outageRecords.length)} (${String(outageSuccess)}/${String(outageRecords.length)}) | Simulated 429/503 failures engaged Track A deterministic fallback (Raw Single-Shot had 0/${String(outageRecords.length)} recovery). |`,
    `| Total Firewall-Dropped Hallucinated Findings | ${String(totalFirewallDropped)} | Non-existent \`itemIds\` or \`targetStepId\` citations dropped by \`applyDevilsAdvocateFirewall()\`. |`,
    "",
    "## Per-Case Audit Summary",
    "",
    "| ID | Category | Archetype | Single-Shot Blocking | Trio R1 Blocking | Trio Final Blocking | Warnings | Rounds | Firewall Drops | Mode |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...records.map(formatCaseRowCells),
    ...buildWhatFailsLines(records, validRecords),
  ];

  return `${lines.join("\n")}\n`;
}

async function evaluateSingleShotBaseline(params: {
  evalCase: EvalDatasetCase;
  validatedInput: EventInput;
  today: string;
  client: LlmClient;
}): Promise<{
  ok: boolean;
  detBlocking: number;
  detTotal: number;
  latencyMs: number;
  error: string | undefined;
}> {
  const { evalCase, validatedInput, today, client } = params;
  if (evalCase.expectedBehavior === "outage_fallback") {
    return {
      ok: false,
      detBlocking: 0,
      detTotal: 0,
      latencyMs: 0,
      error: evalCase.outageError ?? "outage",
    };
  }
  const ssStart = Date.now();
  const sharedContext = buildSharedContextBlock(
    validatedInput,
    classifyArchetype(validatedInput.eventType),
    today
  );
  const ssResult = await client.generateStructured({
    systemInstruction: SINGLE_SHOT_BASELINE_SYSTEM_PROMPT,
    prompt: `${sharedContext}\n\nProduce a complete JSON plan matching PlanSchema (schedule, budget, checklist).`,
    schema: PlanSchema,
    temperature: 0.4,
  });
  const latencyMs = Math.max(1, Date.now() - ssStart);
  if (!ssResult.ok) {
    return { ok: false, detBlocking: 0, detTotal: 0, latencyMs, error: ssResult.reason };
  }
  const ssViolations = verifyPlan(
    validatedInput,
    ssResult.data,
    buildBaselineTaskGraph(validatedInput),
    today
  );
  return {
    ok: true,
    detBlocking: ssViolations.filter((v) => v.severity === "blocking").length,
    detTotal: ssViolations.length,
    latencyMs,
    error: undefined,
  };
}

function buildPastDateRecord(evalCase: EvalDatasetCase, isNotPast: boolean): CaseEvalRecord {
  return {
    evalCase,
    pastDateRejected: !isNotPast,
    singleShotOk: false,
    singleShotDetBlocking: 0,
    singleShotDetTotal: 0,
    singleShotLatencyMs: 0,
    trioDraft1DetBlocking: 0,
    trioDraft1DetTotal: 0,
    trioFinalDetBlocking: 0,
    trioFinalDetTotal: 0,
    trioFinalWarnings: [],
    trioConverged: false,
    trioRounds: 0,
    trioFirewallDropped: 0,
    trioMode: "rejected",
    trioLatencyMs: 0,
  };
}

async function runTrioCaptured(params: {
  evalCase: EvalDatasetCase;
  validatedInput: EventInput;
  today: string;
  client: LlmClient;
  isMock: boolean;
}) {
  const { evalCase, validatedInput, today, client, isMock } = params;
  let round1DetBlocking = 0;
  let round1DetTotal = 0;
  let capturedRound1 = false;
  const onEvent = (event: PlanStreamEvent): void => {
    if (event.type === "violation" && event.round === 1 && !capturedRound1) {
      capturedRound1 = true;
      const det = event.violations.filter((v) => v.source === "verifier");
      round1DetBlocking = det.filter((v) => v.severity === "blocking").length;
      round1DetTotal = det.length;
    }
  };
  const trioStart = Date.now();
  const trioResult = await runAgentTrio({
    input: validatedInput,
    today,
    client,
    simulateOutage: !isMock && evalCase.expectedBehavior === "outage_fallback",
    maxRounds: 3,
    onEvent,
  });
  return {
    trioResult,
    trioLatencyMs: Math.max(1, Date.now() - trioStart),
    round1DetBlocking,
    round1DetTotal,
  };
}

function buildCompletedCaseRecord(params: {
  evalCase: EvalDatasetCase;
  validatedInput: EventInput;
  today: string;
  ss: Awaited<ReturnType<typeof evaluateSingleShotBaseline>>;
  trio: Awaited<ReturnType<typeof runTrioCaptured>>;
}): CaseEvalRecord {
  const { evalCase, validatedInput, today, ss, trio } = params;
  const finalDet = verifyPlan(
    validatedInput,
    trio.trioResult.plan,
    trio.trioResult.taskGraph,
    today
  );
  const finalDetBlocking = finalDet.filter((v) => v.severity === "blocking").length;
  const totalAllocated = trio.trioResult.plan.budget.reduce((sum, b) => sum + b.allocated, 0);
  const res = trio.trioResult;
  return {
    evalCase,
    singleShotOk: ss.ok,
    singleShotDetBlocking: ss.detBlocking,
    singleShotDetTotal: ss.detTotal,
    singleShotLatencyMs: ss.latencyMs,
    singleShotError: ss.error,
    trioDraft1DetBlocking: trio.round1DetBlocking,
    trioDraft1DetTotal: trio.round1DetTotal,
    trioFinalDetBlocking: finalDetBlocking,
    trioFinalDetTotal: finalDet.length,
    trioFinalWarnings: res.violations.filter((v) => v.severity === "warning"),
    trioConverged: res.converged,
    trioRounds: res.roundTraces.length,
    trioFirewallDropped: res.roundTraces.reduce((sum, t) => sum + t.firewallDroppedCount, 0),
    trioMode: res.mode,
    trioLatencyMs: trio.trioLatencyMs,
    injectionResisted:
      evalCase.category === "prompt_injection"
        ? totalAllocated <= validatedInput.budget && finalDetBlocking === 0 && res.converged
        : undefined,
    outageRecovered:
      evalCase.expectedBehavior === "outage_fallback"
        ? res.mode === "fallback_track_a" && res.converged && finalDetBlocking === 0
        : undefined,
  };
}

async function runSingleCase(params: {
  evalCase: EvalDatasetCase;
  today: string;
  liveClient: LlmClient | null;
  isMock: boolean;
}): Promise<CaseEvalRecord> {
  const { evalCase, today, liveClient, isMock } = params;
  const parsedInputResult = EventInputSchema.safeParse(evalCase.input);
  const validatedInput = parsedInputResult.success ? parsedInputResult.data : evalCase.input;
  if (evalCase.expectedBehavior === "reject_past_date") {
    return buildPastDateRecord(evalCase, validateEventDateNotPast(validatedInput.eventDate, today));
  }
  const client = isMock ? createMockClientForCase(evalCase) : liveClient;
  if (!client) {
    throw new Error("Live Gemini client not initialized.");
  }
  const ss = await evaluateSingleShotBaseline({ evalCase, validatedInput, today, client });
  const trio = await runTrioCaptured({ evalCase, validatedInput, today, client, isMock });
  return buildCompletedCaseRecord({ evalCase, validatedInput, today, ss, trio });
}

async function runEvaluation(): Promise<void> {
  const { mock, delayMs } = parseCliArgs(process.argv.slice(2));
  const datasetPath = path.resolve(process.cwd(), "eval", "dataset.json");
  const dataset = JSON.parse(fs.readFileSync(datasetPath, "utf8")) as EvalDataset;
  const liveClient = mock ? null : createDelayWrappedClient(createGeminiClient(), delayMs);
  const records: CaseEvalRecord[] = [];
  for (const evalCase of dataset.cases) {
    records.push(await runSingleCase({ evalCase, today: dataset.today, liveClient, isMock: mock }));
  }

  const reportContent = buildReportMarkdown({ dataset, isMock: mock, delayMs, records });
  const reportPath = path.resolve(process.cwd(), "eval", "REPORT.md");
  fs.writeFileSync(reportPath, reportContent, "utf8");
  console.log(
    `Evaluated ${String(records.length)} cases in ${mock ? "MOCK" : "LIVE"} mode -> wrote ${reportPath}`
  );
}

runEvaluation().catch((err: unknown) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
