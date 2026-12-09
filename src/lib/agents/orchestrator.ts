import { classifyArchetype } from "../core/dates";
import { generateFallbackPlan } from "../core/fallbackPlanner";
import type {
  Deliverable,
  EventInput,
  Plan,
  PlanResult,
  RoundTrace,
  TaskGraph,
  TaskStep,
  Violation,
} from "../core/schemas";
import { verifyPlan } from "../core/verifier";
import type { LlmClient } from "../llm/types";
import { runDevilsAdvocate } from "./devilsAdvocate";
import { runMastermind } from "./mastermind";
import { executeWorkhorseSteps } from "./workhorse";

export type PlanStreamStage =
  | "mastermind"
  | "workhorse"
  | "devils_advocate"
  | "rework"
  | "fallback";

export type PlanStreamEvent =
  | {
      type: "stage";
      stage: PlanStreamStage;
      message: string;
      round?: number;
      timestamp: string;
    }
  | {
      type: "round";
      trace: RoundTrace;
      timestamp: string;
    }
  | {
      type: "violation";
      round: number;
      blockingCount: number;
      warningCount: number;
      firewallDroppedCount: number;
      violations: Violation[];
      timestamp: string;
    }
  | {
      type: "final";
      result: PlanResult;
      timestamp: string;
    }
  | {
      type: "error";
      error: string;
      code?: string;
      timestamp: string;
    };

export interface RunAgentTrioParams {
  input: EventInput;
  today: string;
  client: LlmClient;
  simulateOutage?: boolean;
  maxRounds?: number;
  onEvent?: (event: PlanStreamEvent) => void;
}

function nowIso(): string {
  return new Date().toISOString();
}

function emitEvent(
  onEvent: ((event: PlanStreamEvent) => void) | undefined,
  event: PlanStreamEvent
): void {
  if (!onEvent) {
    return;
  }
  onEvent(event);
}

function resolveWorkhorseStepIdForViolation(
  violation: Violation,
  workhorseSteps: TaskStep[],
  workhorseById: ReadonlyMap<string, TaskStep>
): string | undefined {
  if (workhorseById.has(violation.targetStepId)) {
    return violation.targetStepId;
  }

  let preferredDeliverable: Deliverable = "checklist";
  if (violation.category === "budget") {
    preferredDeliverable = "budget";
  } else if (violation.category === "schedule") {
    preferredDeliverable = "schedule";
  }

  const matchingStep = workhorseSteps.find(
    (s) => s.deliverable === preferredDeliverable
  );
  return matchingStep?.id ?? workhorseSteps[0]?.id;
}

function groupBlockingViolationsByStep(
  blockingViolations: Violation[],
  taskGraph: TaskGraph
): { orderedStepIds: string[]; grouped: Map<string, Violation[]> } {
  const workhorseSteps = taskGraph.steps.filter((s) => s.assignedTo === "workhorse");
  const workhorseById = new Map<string, TaskStep>(
    workhorseSteps.map((s) => [s.id, s])
  );

  const grouped = new Map<string, Violation[]>();
  const orderedStepIds: string[] = [];

  for (const violation of blockingViolations) {
    const resolvedStepId = resolveWorkhorseStepIdForViolation(
      violation,
      workhorseSteps,
      workhorseById
    );
    if (!resolvedStepId) {
      continue;
    }
    const existing = grouped.get(resolvedStepId);
    if (existing) {
      existing.push(violation);
    } else {
      grouped.set(resolvedStepId, [violation]);
      orderedStepIds.push(resolvedStepId);
    }
  }

  return { orderedStepIds, grouped };
}

function runTrackAFallback(params: {
  input: EventInput;
  today: string;
  reason: string;
  startedAtMs: number;
  priorTraces: RoundTrace[];
  onEvent?: (event: PlanStreamEvent) => void;
}): PlanResult {
  const fallbackStartMs = Date.now();
  const fallbackStartedAt = nowIso();
  const roundNumber = params.priorTraces.length + 1;

  emitEvent(params.onEvent, {
    type: "stage",
    stage: "fallback",
    message: `Switching to deterministic Track A fallback planner (${params.reason}).`,
    round: roundNumber,
    timestamp: fallbackStartedAt,
  });

  const { archetype, taskGraph, plan } = generateFallbackPlan(
    params.input,
    params.today
  );
  const violations = verifyPlan(params.input, plan, taskGraph, params.today);
  const blockingViolations = violations.filter((v) => v.severity === "blocking");
  const warningCount = violations.filter((v) => v.severity === "warning").length;

  const fallbackTrace: RoundTrace = {
    round: roundNumber,
    startedAt: fallbackStartedAt,
    durationMs: Math.max(0, Date.now() - fallbackStartMs),
    deterministicViolationCount: violations.length,
    llmFindingCount: 0,
    firewallDroppedCount: 0,
    blockingCount: blockingViolations.length,
    warningCount,
    rejectedStepIds: [],
    reworkedStepIds: [],
    fallbackUsed: true,
    fallbackReason: params.reason,
  };

  const eventTimestamp = nowIso();
  emitEvent(params.onEvent, {
    type: "round",
    trace: fallbackTrace,
    timestamp: eventTimestamp,
  });
  emitEvent(params.onEvent, {
    type: "violation",
    round: roundNumber,
    blockingCount: blockingViolations.length,
    warningCount,
    firewallDroppedCount: 0,
    violations,
    timestamp: eventTimestamp,
  });

  return {
    input: params.input,
    archetype,
    today: params.today,
    mode: "fallback_track_a",
    taskGraph,
    plan,
    violations,
    unresolved: blockingViolations,
    roundTraces: [...params.priorTraces, fallbackTrace],
    converged: blockingViolations.length === 0,
    totalDurationMs: Math.max(0, Date.now() - params.startedAtMs),
  };
}

/**
 * Orchestrates Mastermind -> Workhorse (layered parallel) -> Devil's Advocate
 * (+ firewall & monotonic merge) -> targeted rework up to maxRounds (default 3),
 * with deterministic Track A fallback on outage or unrecoverable LLM failure.
 */
export async function runAgentTrio(
  params: RunAgentTrioParams
): Promise<PlanResult> {
  const startedAtMs = Date.now();
  const maxRounds = Math.max(1, params.maxRounds ?? 3);
  const archetype = classifyArchetype(params.input.eventType);
  const roundTraces: RoundTrace[] = [];

  if (params.simulateOutage) {
    return runTrackAFallback({
      input: params.input,
      today: params.today,
      reason: "simulated_outage",
      startedAtMs,
      priorTraces: roundTraces,
      onEvent: params.onEvent,
    });
  }

  emitEvent(params.onEvent, {
    type: "stage",
    stage: "mastermind",
    message: "Mastermind is decomposing the event brief into a dependency-aware TaskGraph.",
    timestamp: nowIso(),
  });

  const mastermindResult = await runMastermind({
    client: params.client,
    input: params.input,
    archetype,
    today: params.today,
  });

  if (!mastermindResult.ok) {
    return runTrackAFallback({
      input: params.input,
      today: params.today,
      reason: mastermindResult.reason,
      startedAtMs,
      priorTraces: roundTraces,
      onEvent: params.onEvent,
    });
  }

  const taskGraph = mastermindResult.taskGraph;
  const allWorkhorseStepIds = taskGraph.steps
    .filter((s) => s.assignedTo === "workhorse")
    .map((s) => s.id);

  let roundStartMs = Date.now();
  let roundStartedAt = nowIso();

  emitEvent(params.onEvent, {
    type: "stage",
    stage: "workhorse",
    round: 1,
    message: `Workhorse is executing ${allWorkhorseStepIds.length} step(s) across topological DAG layers.`,
    timestamp: roundStartedAt,
  });

  const initialWorkhorse = await executeWorkhorseSteps({
    client: params.client,
    input: params.input,
    archetype,
    today: params.today,
    taskGraph,
    stepIdsToRun: allWorkhorseStepIds,
  });

  if (!initialWorkhorse.ok) {
    return runTrackAFallback({
      input: params.input,
      today: params.today,
      reason: initialWorkhorse.reason,
      startedAtMs,
      priorTraces: roundTraces,
      onEvent: params.onEvent,
    });
  }

  let currentPlan: Plan = initialWorkhorse.plan;
  let reworkedInCurrentRound: string[] = [];

  let bestPlan: Plan = currentPlan;
  let bestViolations: Violation[] = [];
  let bestBlockingCount = Number.POSITIVE_INFINITY;
  let bestWarningCount = Number.POSITIVE_INFINITY;
  let converged = false;

  for (let round = 1; round <= maxRounds; round += 1) {
    const deterministicViolations = verifyPlan(
      params.input,
      currentPlan,
      taskGraph,
      params.today
    );

    emitEvent(params.onEvent, {
      type: "stage",
      stage: "devils_advocate",
      round,
      message: `Auditing Round ${round} candidate plan with deterministic verifier and Devil's Advocate.`,
      timestamp: nowIso(),
    });

    const daResult = await runDevilsAdvocate({
      client: params.client,
      input: params.input,
      archetype,
      today: params.today,
      taskGraph,
      plan: currentPlan,
      deterministicViolations,
    });

    if (!daResult.ok) {
      return runTrackAFallback({
        input: params.input,
        today: params.today,
        reason: daResult.reason,
        startedAtMs,
        priorTraces: roundTraces,
        onEvent: params.onEvent,
      });
    }

    const mergedViolations = daResult.mergedViolations;
    const blockingViolations = mergedViolations.filter(
      (v) => v.severity === "blocking"
    );
    const warningViolations = mergedViolations.filter(
      (v) => v.severity === "warning"
    );

    const { orderedStepIds: rejectedStepIds, grouped: groupedBlocking } =
      groupBlockingViolationsByStep(blockingViolations, taskGraph);

    const trace: RoundTrace = {
      round,
      startedAt: roundStartedAt,
      durationMs: Math.max(0, Date.now() - roundStartMs),
      deterministicViolationCount: deterministicViolations.length,
      llmFindingCount: daResult.llmFindingCount,
      firewallDroppedCount: daResult.firewallDroppedCount,
      blockingCount: blockingViolations.length,
      warningCount: warningViolations.length,
      rejectedStepIds,
      reworkedStepIds: reworkedInCurrentRound,
      fallbackUsed: false,
    };

    roundTraces.push(trace);

    const eventTimestamp = nowIso();
    emitEvent(params.onEvent, {
      type: "round",
      trace,
      timestamp: eventTimestamp,
    });
    emitEvent(params.onEvent, {
      type: "violation",
      round,
      blockingCount: blockingViolations.length,
      warningCount: warningViolations.length,
      firewallDroppedCount: daResult.firewallDroppedCount,
      violations: mergedViolations,
      timestamp: eventTimestamp,
    });

    const isBetterPlan =
      blockingViolations.length < bestBlockingCount ||
      (blockingViolations.length === bestBlockingCount &&
        warningViolations.length < bestWarningCount);

    if (isBetterPlan) {
      bestPlan = currentPlan;
      bestViolations = mergedViolations;
      bestBlockingCount = blockingViolations.length;
      bestWarningCount = warningViolations.length;
    }

    if (blockingViolations.length === 0) {
      converged = true;
      break;
    }

    if (round < maxRounds && rejectedStepIds.length > 0) {
      roundStartMs = Date.now();
      roundStartedAt = nowIso();

      emitEvent(params.onEvent, {
        type: "stage",
        stage: "rework",
        round: round + 1,
        message: `Workhorse is reworking ${rejectedStepIds.length} targeted step(s): ${rejectedStepIds.join(", ")}.`,
        timestamp: roundStartedAt,
      });

      // Include any warnings on the same targeted steps so Workhorse can clean them up together
      const violationsForSteps = new Map<string, Violation[]>();
      for (const stepId of rejectedStepIds) {
        const stepBlocking = groupedBlocking.get(stepId) ?? [];
        const stepWarnings = warningViolations.filter(
          (w) => w.targetStepId === stepId
        );
        violationsForSteps.set(stepId, [...stepBlocking, ...stepWarnings]);
      }

      const reworkResult = await executeWorkhorseSteps({
        client: params.client,
        input: params.input,
        archetype,
        today: params.today,
        taskGraph,
        stepIdsToRun: rejectedStepIds,
        existingPlan: currentPlan,
        violationsForSteps,
      });

      if (!reworkResult.ok) {
        return runTrackAFallback({
          input: params.input,
          today: params.today,
          reason: reworkResult.reason,
          startedAtMs,
          priorTraces: roundTraces,
          onEvent: params.onEvent,
        });
      }

      currentPlan = reworkResult.plan;
      reworkedInCurrentRound = [...rejectedStepIds];
    }
  }

  const unresolved = converged
    ? []
    : bestViolations.filter((v) => v.severity === "blocking");

  return {
    input: params.input,
    archetype,
    today: params.today,
    mode: "trio",
    taskGraph,
    plan: bestPlan,
    violations: bestViolations,
    unresolved,
    roundTraces,
    converged,
    totalDurationMs: Math.max(0, Date.now() - startedAtMs),
  };
}
