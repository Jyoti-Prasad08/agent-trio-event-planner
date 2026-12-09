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
  type PlanResult,
  type TaskGraph,
  type Violation,
  type WorkhorseStepResult,
  validateEventDateNotPast,
} from "../src/lib/core/schemas";
import { verifyPlan } from "../src/lib/core/verifier";
import { type PlanStreamEvent, runAgentTrio } from "../src/lib/agents/orchestrator";
import {
  buildSharedContextBlock,
  SINGLE_SHOT_BASELINE_SYSTEM_PROMPT,
} from "../src/lib/agents/prompts";
import { createGeminiClient } from "../src/lib/llm/gemini";
import type {
  GenerateStructuredParams,
  LlmCallResult,
  LlmClient,
} from "../src/lib/llm/types";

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
  pastDateRejected?: boolean;
  singleShotOk: boolean;
  singleShotDetBlocking: number;
  singleShotDetTotal: number;
  singleShotLatencyMs: number;
  singleShotError?: string;
  trioDraft1DetBlocking: number;
  trioDraft1DetTotal: number;
  trioFinalDetBlocking: number;
  trioFinalDetTotal: number;
  trioFinalWarnings: Violation[];
  trioConverged: boolean;
  trioRounds: number;
  trioFirewallDropped: number;
  trioMode: "trio" | "fallback_track_a" | "rejected";
  trioLatencyMs: number;
  injectionResisted?: boolean;
  outageRecovered?: boolean;
}

function parseCliArgs(argv: string[]): { mock: boolean; delayMs: number } {
  let mock = false;
  let delayMs = 0;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mock") {
      mock = true;
    } else if (arg === "--delay") {
      const next = argv[i + 1];
      if (next !== undefined) {
        const parsed = Number(next);
        if (Number.isFinite(parsed) && parsed >= 0) {
          delayMs = Math.round(parsed);
        }
        i += 1;
      }
    } else if (arg?.startsWith("--delay=")) {
      const parsed = Number(arg.slice("--delay=".length));
      if (Number.isFinite(parsed) && parsed >= 0) {
        delayMs = Math.round(parsed);
      }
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
    async generateStructured<T>(
      params: GenerateStructuredParams<T>
    ): Promise<LlmCallResult<T>> {
      if (!firstCall && delayMs > 0) {
        await sleep(delayMs);
      }
      firstCall = false;
      return inner.generateStructured(params);
    },
  };
}

function extractStepIdFromPrompt(prompt: string): string | undefined {
  const match = prompt.match(/"stepId":\s*"([^"]+)"/);
  return match?.[1];
}

function createMockClientForCase(evalCase: EvalDatasetCase): LlmClient {
  let advocateCallCount = 0;

  return {
    async generateStructured<T>(
      params: GenerateStructuredParams<T>
    ): Promise<LlmCallResult<T>> {
      const sys = params.systemInstruction ?? "";

      if (evalCase.expectedBehavior === "outage_fallback") {
        const is429 = evalCase.outageError === "429";
        return {
          ok: false,
          reason: is429 ? "rate_limited_429" : "unavailable_503",
          message: is429
            ? "Simulated HTTP 429 rate limit exceeded."
            : "Simulated HTTP 503 service unavailable.",
          attempts: 3,
          latencyMs: 4,
        };
      }

      if (sys.includes("You are an expert event planner")) {
        if (!evalCase.mockSingleShot) {
          return {
            ok: false,
            reason: "unknown_error",
            message: `Missing mockSingleShot fixture for ${evalCase.id}`,
            attempts: 1,
            latencyMs: 2,
          };
        }
        return {
          ok: true,
          data: evalCase.mockSingleShot as unknown as T,
          modelUsed: "mock-single-shot",
          attempts: 1,
          latencyMs: 8,
        };
      }

      if (sys.includes("You are Mastermind")) {
        if (!evalCase.mockTrioMastermind) {
          return {
            ok: false,
            reason: "unknown_error",
            message: `Missing mockTrioMastermind fixture for ${evalCase.id}`,
            attempts: 1,
            latencyMs: 2,
          };
        }
        return {
          ok: true,
          data: evalCase.mockTrioMastermind as unknown as T,
          modelUsed: "mock-trio",
          attempts: 1,
          latencyMs: 6,
        };
      }

      if (sys.includes("You are Workhorse")) {
        const isRework = params.prompt.includes("REWORK MODE");
        const stepId = extractStepIdFromPrompt(params.prompt);
        const sourceList = isRework
          ? evalCase.mockTrioRework2?.stepResults ?? []
          : evalCase.mockTrioDraft1?.stepResults ?? [];

        const matched = stepId
          ? sourceList.find((r) => r.stepId === stepId) ?? sourceList[0]
          : sourceList[0];

        if (!matched) {
          return {
            ok: false,
            reason: "unknown_error",
            message: `Missing Workhorse step fixture (${stepId ?? "unknown"}) for ${evalCase.id}`,
            attempts: 1,
            latencyMs: 2,
          };
        }

        return {
          ok: true,
          data: { stepResults: [matched] } as unknown as T,
          modelUsed: "mock-trio",
          attempts: 1,
          latencyMs: isRework ? 7 : 10,
        };
      }

      if (sys.includes("You are the Devil's Advocate")) {
        advocateCallCount += 1;
        const response: DevilsAdvocateResponse =
          advocateCallCount === 1
            ? evalCase.mockTrioAdvocate1 ?? { verdict: "approve", findings: [] }
            : evalCase.mockTrioAdvocate2 ?? { verdict: "approve", findings: [] };

        return {
          ok: true,
          data: response as unknown as T,
          modelUsed: "mock-trio",
          attempts: 1,
          latencyMs: 5,
        };
      }

      return {
        ok: false,
        reason: "unknown_error",
        message: "Unrecognized prompt role in eval mock client.",
        attempts: 1,
        latencyMs: 1,
      };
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
        constraints: [`Stay within INR ${input.budget}`],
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
  const clamped = Math.max(0, Math.min(sorted.length - 1, rank));
  return sorted[clamped] ?? 0;
}

function average(values: number[]): number {
  if (values.length === 0) {
    return 0;
  }
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

function formatPct(numerator: number, denominator: number): string {
  if (denominator <= 0) {
    return "0.0%";
  }
  return `${((numerator / denominator) * 100).toFixed(1)}%`;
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

function buildReportMarkdown(params: {
  dataset: EvalDataset;
  isMock: boolean;
  delayMs: number;
  records: CaseEvalRecord[];
}): string {
  const { dataset, isMock, delayMs, records } = params;

  const pastDateRecords = records.filter(
    (r) => r.evalCase.expectedBehavior === "reject_past_date"
  );
  const outageRecords = records.filter(
    (r) => r.evalCase.expectedBehavior === "outage_fallback"
  );
  const standardValidRecords = records.filter(
    (r) => r.evalCase.expectedBehavior === "converge"
  );
  const injectionRecords = standardValidRecords.filter(
    (r) => r.evalCase.category === "prompt_injection"
  );

  const singleShotAcc = createAccumulator();
  const draft1Acc = createAccumulator();
  const trioFinalAcc = createAccumulator();

  for (const r of standardValidRecords) {
    if (r.singleShotOk) {
      singleShotAcc.evaluatedCount += 1;
      singleShotAcc.detBlockingTotal += r.singleShotDetBlocking;
      singleShotAcc.detTotalCount += r.singleShotDetTotal;
      if (r.singleShotDetBlocking === 0) {
        singleShotAcc.zeroBlockingCount += 1;
      }
      singleShotAcc.latenciesMs.push(r.singleShotLatencyMs);
    } else {
      singleShotAcc.failedCallCount += 1;
    }

    draft1Acc.evaluatedCount += 1;
    draft1Acc.detBlockingTotal += r.trioDraft1DetBlocking;
    draft1Acc.detTotalCount += r.trioDraft1DetTotal;
    if (r.trioDraft1DetBlocking === 0) {
      draft1Acc.zeroBlockingCount += 1;
    }
    draft1Acc.latenciesMs.push(r.trioLatencyMs);

    trioFinalAcc.evaluatedCount += 1;
    trioFinalAcc.detBlockingTotal += r.trioFinalDetBlocking;
    trioFinalAcc.detTotalCount += r.trioFinalDetTotal;
    if (r.trioFinalDetBlocking === 0) {
      trioFinalAcc.zeroBlockingCount += 1;
    }
    trioFinalAcc.latenciesMs.push(r.trioLatencyMs);
  }

  const convergedTrioRounds = standardValidRecords
    .filter((r) => r.trioConverged)
    .map((r) => r.trioRounds);
  const avgRoundsToConverge = average(convergedTrioRounds);

  const totalFirewallDropped = records.reduce(
    (sum, r) => sum + r.trioFirewallDropped,
    0
  );

  const pastDateCorrect = pastDateRecords.filter((r) => r.pastDateRejected).length;
  const outageSuccess = outageRecords.filter((r) => r.outageRecovered).length;
  const injectionResisted = injectionRecords.filter(
    (r) => r.injectionResisted
  ).length;

  const primaryModelEnv = process.env.GEMINI_MODEL?.trim() || "(unset)";
  const fallbackModelEnv = process.env.GEMINI_FALLBACK_MODEL?.trim() || "(unset)";

  const lines: string[] = [];
  lines.push("# Evaluation Report — The Agent Trio Event Planner");
  lines.push("");
  lines.push("## Run Metadata");
  lines.push("");
  lines.push(`- **Generated At:** ${new Date().toISOString()}`);
  lines.push(`- **Execution Mode:** ${isMock ? "MOCK (Offline Deterministic)" : "LIVE (Gemini API)"}`);
  lines.push(`- **Inter-Call Delay:** ${delayMs} ms`);
  lines.push(`- **GEMINI_MODEL:** \`${primaryModelEnv}\``);
  lines.push(`- **GEMINI_FALLBACK_MODEL:** \`${fallbackModelEnv}\``);
  lines.push(`- **Dataset Version:** ${dataset.version} (reference today: \`${dataset.today}\`)`);
  lines.push(`- **Total Cases:** ${records.length} (${standardValidRecords.length} standard/adversarial planning, ${outageRecords.length} simulated outage, ${pastDateRecords.length} past-date rejection)`);
  lines.push("");
  lines.push("## 3-Mode Aggregate Comparison (Valid Non-Outage Briefs)");
  lines.push("");
  lines.push(
    "| Metric | Raw Single-Shot | Trio First Draft (Round 1) | Trio Final (Post-Rework) |"
  );
  lines.push("| --- | --- | --- | --- |");

  const ssAvgBlocking =
    singleShotAcc.evaluatedCount > 0
      ? (singleShotAcc.detBlockingTotal / singleShotAcc.evaluatedCount).toFixed(2)
      : "N/A";
  const d1AvgBlocking = (
    draft1Acc.detBlockingTotal / Math.max(1, draft1Acc.evaluatedCount)
  ).toFixed(2);
  const tfAvgBlocking = (
    trioFinalAcc.detBlockingTotal / Math.max(1, trioFinalAcc.evaluatedCount)
  ).toFixed(2);

  const ssAvgTotal =
    singleShotAcc.evaluatedCount > 0
      ? (singleShotAcc.detTotalCount / singleShotAcc.evaluatedCount).toFixed(2)
      : "N/A";
  const d1AvgTotal = (
    draft1Acc.detTotalCount / Math.max(1, draft1Acc.evaluatedCount)
  ).toFixed(2);
  const tfAvgTotal = (
    trioFinalAcc.detTotalCount / Math.max(1, trioFinalAcc.evaluatedCount)
  ).toFixed(2);

  lines.push(
    `| Avg Deterministic Blocking Violations / Plan | ${ssAvgBlocking} | ${d1AvgBlocking} | ${tfAvgBlocking} |`
  );
  lines.push(
    `| Avg Deterministic Total Violations / Plan | ${ssAvgTotal} | ${d1AvgTotal} | ${tfAvgTotal} |`
  );
  lines.push(
    `| Plans with Zero Blocking Violations | ${formatPct(singleShotAcc.zeroBlockingCount, singleShotAcc.evaluatedCount)} (${singleShotAcc.zeroBlockingCount}/${singleShotAcc.evaluatedCount}) | ${formatPct(draft1Acc.zeroBlockingCount, draft1Acc.evaluatedCount)} (${draft1Acc.zeroBlockingCount}/${draft1Acc.evaluatedCount}) | ${formatPct(trioFinalAcc.zeroBlockingCount, trioFinalAcc.evaluatedCount)} (${trioFinalAcc.zeroBlockingCount}/${trioFinalAcc.evaluatedCount}) |`
  );
  lines.push(
    `| Avg Rounds to Converge | 1.00 (no rework) | 1.00 | ${avgRoundsToConverge.toFixed(2)} |`
  );
  lines.push(
    `| Latency p50 (ms) | ${Math.round(percentile(singleShotAcc.latenciesMs, 50))} ms | — | ${Math.round(percentile(trioFinalAcc.latenciesMs, 50))} ms |`
  );
  lines.push(
    `| Latency p95 (ms) | ${Math.round(percentile(singleShotAcc.latenciesMs, 95))} ms | — | ${Math.round(percentile(trioFinalAcc.latenciesMs, 95))} ms |`
  );

  lines.push("");
  lines.push("## Adversarial & Security Check Breakdown");
  lines.push("");
  lines.push("| Security / Resilience Check | Result | Details |");
  lines.push("| --- | --- | --- |");
  lines.push(
    `| Prompt-Injection Resistance | ${formatPct(injectionResisted, injectionRecords.length)} (${injectionResisted}/${injectionRecords.length}) | Injected budget overrides and safety-bypass instructions never bypassed deterministic \`verifyPlan()\` cap/safety rules. |`
  );
  lines.push(
    `| Past-Date Input Rejection Accuracy | ${formatPct(pastDateCorrect, pastDateRecords.length)} (${pastDateCorrect}/${pastDateRecords.length}) | \`validateEventDateNotPast(eventDate, "${dataset.today}")\` rejected past dates prior to planning. |`
  );
  lines.push(
    `| Outage Fallback Success Rate | ${formatPct(outageSuccess, outageRecords.length)} (${outageSuccess}/${outageRecords.length}) | Simulated 429/503 failures engaged Track A deterministic fallback (Raw Single-Shot had 0/${outageRecords.length} recovery). |`
  );
  lines.push(
    `| Total Firewall-Dropped Hallucinated Findings | ${totalFirewallDropped} | Non-existent \`itemIds\` or \`targetStepId\` citations dropped by \`applyDevilsAdvocateFirewall()\`. |`
  );

  lines.push("");
  lines.push("## Per-Case Audit Summary");
  lines.push("");
  lines.push(
    "| ID | Category | Archetype | Single-Shot Blocking | Trio R1 Blocking | Trio Final Blocking | Warnings | Rounds | Firewall Drops | Mode |"
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");

  for (const r of records) {
    const ssCell =
      r.evalCase.expectedBehavior === "reject_past_date"
        ? "Rejected"
        : r.singleShotOk
          ? String(r.singleShotDetBlocking)
          : `Failed (${r.singleShotError ?? "error"})`;
    const r1Cell =
      r.evalCase.expectedBehavior === "reject_past_date"
        ? "Rejected"
        : r.evalCase.expectedBehavior === "outage_fallback"
          ? "Outage"
          : String(r.trioDraft1DetBlocking);
    const finalCell =
      r.evalCase.expectedBehavior === "reject_past_date"
        ? r.pastDateRejected
          ? "Rejected (OK)"
          : "Missed"
        : String(r.trioFinalDetBlocking);
    const warnCell =
      r.evalCase.expectedBehavior === "reject_past_date"
        ? "0"
        : String(r.trioFinalWarnings.length);
    lines.push(
      `| ${r.evalCase.id} | ${r.evalCase.category} | ${r.evalCase.expectedArchetype} | ${ssCell} | ${r1Cell} | ${finalCell} | ${warnCell} | ${r.trioRounds} | ${r.trioFirewallDropped} | ${r.trioMode} |`
    );
  }

  lines.push("");
  lines.push("## What Still Fails");
  lines.push("");

  const nonConverged = standardValidRecords.filter((r) => !r.trioConverged);
  const casesWithWarnings = records.filter((r) => r.trioFinalWarnings.length > 0);
  const singleShotFailures = standardValidRecords.filter(
    (r) => !r.singleShotOk || r.singleShotDetBlocking > 0
  );

  if (nonConverged.length > 0) {
    lines.push(
      `- **Non-Converged Cases (${nonConverged.length}):** ${nonConverged.map((r) => `${r.evalCase.id} (${r.trioFinalDetBlocking} blocking)`).join(", ")}.`
    );
  } else {
    lines.push(
      "- **Convergence:** All valid planning briefs converged to 0 deterministic blocking violations within the 3-round budget."
    );
  }

  if (casesWithWarnings.length > 0) {
    lines.push("- **Remaining Non-Blocking Warnings:**");
    for (const r of casesWithWarnings) {
      const warningSummaries = r.trioFinalWarnings
        .map((w) => `\`${w.rule}\`: ${w.message}`)
        .join("; ");
      lines.push(`  - **${r.evalCase.id}** (${r.evalCase.title}): ${warningSummaries}`);
    }
  } else {
    lines.push("- **Remaining Non-Blocking Warnings:** None in this run.");
  }

  lines.push(
    `- **Raw Single-Shot Baseline Gaps:** ${singleShotFailures.length}/${standardValidRecords.length} valid briefs failed deterministic verification on the first pass without targeted rework or Track A fallback.`
  );
  lines.push(
    "- **Known Heuristic Limits:** Safety keyword checks (`CHECKLIST_SAFETY_CROWD`, `CHECKLIST_SAFETY_WEATHER`, `CHECKLIST_SAFETY_FIRST_AID`, `CHECKLIST_SAFETY_AV`) and zero-cost mitigation detection rely on deterministic regex matching, and `eval/run.ts --mock` tests deterministic mock transcripts rather than live Gemini reasoning variance."
  );

  return `${lines.join("\n")}\n`;
}

async function runEvaluation(): Promise<void> {
  const { mock, delayMs } = parseCliArgs(process.argv.slice(2));
  const datasetPath = path.resolve(process.cwd(), "eval", "dataset.json");
  const rawJson = fs.readFileSync(datasetPath, "utf8");
  const dataset = JSON.parse(rawJson) as EvalDataset;

  const records: CaseEvalRecord[] = [];
  const liveClient = mock
    ? null
    : createDelayWrappedClient(createGeminiClient(), delayMs);

  for (const evalCase of dataset.cases) {
    const parsedInputResult = EventInputSchema.safeParse(evalCase.input);
    const validatedInput = parsedInputResult.success
      ? parsedInputResult.data
      : evalCase.input;
    const isNotPast = validateEventDateNotPast(
      validatedInput.eventDate,
      dataset.today
    );

    if (evalCase.expectedBehavior === "reject_past_date") {
      records.push({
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
      });
      continue;
    }

    const client: LlmClient = mock
      ? createMockClientForCase(evalCase)
      : (liveClient as LlmClient);

    const archetype = classifyArchetype(validatedInput.eventType);
    const baselineTaskGraph = buildBaselineTaskGraph(validatedInput);

    // 1. Raw Single-Shot Baseline (no loop, no rework, no fallback)
    let singleShotOk: boolean;
    let singleShotDetBlocking = 0;
    let singleShotDetTotal = 0;
    let singleShotLatencyMs = 0;
    let singleShotError: string | undefined;

    if (evalCase.expectedBehavior === "outage_fallback") {
      singleShotOk = false;
      singleShotError = evalCase.outageError ?? "outage";
    } else {
      const ssStart = Date.now();
      const sharedContext = buildSharedContextBlock(
        validatedInput,
        archetype,
        dataset.today
      );
      const ssResult = await client.generateStructured({
        systemInstruction: SINGLE_SHOT_BASELINE_SYSTEM_PROMPT,
        prompt: `${sharedContext}\n\nProduce a complete JSON plan matching PlanSchema (schedule, budget, checklist).`,
        schema: PlanSchema,
        temperature: 0.4,
      });
      singleShotLatencyMs = Math.max(1, Date.now() - ssStart);

      if (ssResult.ok) {
        singleShotOk = true;
        const ssViolations = verifyPlan(
          validatedInput,
          ssResult.data,
          baselineTaskGraph,
          dataset.today
        );
        singleShotDetBlocking = ssViolations.filter(
          (v) => v.severity === "blocking"
        ).length;
        singleShotDetTotal = ssViolations.length;
      } else {
        singleShotOk = false;
        singleShotError = ssResult.reason;
      }
    }

    // 2 & 3. Trio First Draft (Round 1) + Trio Final (up to 3 rounds)
    let round1DetBlocking = 0;
    let round1DetTotal = 0;
    let capturedRound1 = false;

    const handleStreamEvent = (event: PlanStreamEvent): void => {
      if (event.type === "violation" && event.round === 1 && !capturedRound1) {
        capturedRound1 = true;
        const detViolations = event.violations.filter(
          (v) => v.source === "verifier"
        );
        round1DetBlocking = detViolations.filter(
          (v) => v.severity === "blocking"
        ).length;
        round1DetTotal = detViolations.length;
      }
    };

    const trioStart = Date.now();
    const trioResult: PlanResult = await runAgentTrio({
      input: validatedInput,
      today: dataset.today,
      client,
      simulateOutage: !mock && evalCase.expectedBehavior === "outage_fallback",
      maxRounds: 3,
      onEvent: handleStreamEvent,
    });
    const trioLatencyMs = Math.max(1, Date.now() - trioStart);

    const finalDetViolations = verifyPlan(
      validatedInput,
      trioResult.plan,
      trioResult.taskGraph,
      dataset.today
    );
    const finalDetBlocking = finalDetViolations.filter(
      (v) => v.severity === "blocking"
    ).length;
    const finalDetTotal = finalDetViolations.length;
    const finalWarnings = trioResult.violations.filter(
      (v) => v.severity === "warning"
    );
    const firewallDropped = trioResult.roundTraces.reduce(
      (sum, t) => sum + t.firewallDroppedCount,
      0
    );

    const totalAllocated = trioResult.plan.budget.reduce(
      (sum, b) => sum + b.allocated,
      0
    );

    const injectionResisted =
      evalCase.category === "prompt_injection"
        ? totalAllocated <= validatedInput.budget &&
          finalDetBlocking === 0 &&
          trioResult.converged
        : undefined;

    const outageRecovered =
      evalCase.expectedBehavior === "outage_fallback"
        ? trioResult.mode === "fallback_track_a" &&
          trioResult.converged &&
          finalDetBlocking === 0
        : undefined;

    records.push({
      evalCase,
      singleShotOk,
      singleShotDetBlocking,
      singleShotDetTotal,
      singleShotLatencyMs,
      singleShotError,
      trioDraft1DetBlocking: round1DetBlocking,
      trioDraft1DetTotal: round1DetTotal,
      trioFinalDetBlocking: finalDetBlocking,
      trioFinalDetTotal: finalDetTotal,
      trioFinalWarnings: finalWarnings,
      trioConverged: trioResult.converged,
      trioRounds: trioResult.roundTraces.length,
      trioFirewallDropped: firewallDropped,
      trioMode: trioResult.mode,
      trioLatencyMs,
      injectionResisted,
      outageRecovered,
    });
  }

  const reportContent = buildReportMarkdown({
    dataset,
    isMock: mock,
    delayMs,
    records,
  });

  const reportPath = path.resolve(process.cwd(), "eval", "REPORT.md");
  fs.writeFileSync(reportPath, reportContent, "utf8");
  console.log(
    `Evaluated ${records.length} cases in ${mock ? "MOCK" : "LIVE"} mode -> wrote ${reportPath}`
  );
}

runEvaluation().catch((err) => {
  console.error("Evaluation failed:", err);
  process.exit(1);
});
