import type {
  Archetype,
  EventInput,
  Plan,
  RoundTrace,
  TaskGraph,
  Violation,
} from "../core/schemas";
import {
  type PlanStreamEvent,
  emitEvent,
  groupBlockingViolationsByStep,
  nowIso,
} from "./orchestratorHelpers";
import type { AgentTeamPort } from "./port";

export interface LoopState {
  currentPlan: Plan;
  reworkedInCurrentRound: string[];
  fallbackStepIdsInCurrentRound: string[];
  bestPlan: Plan;
  bestViolations: Violation[];
  bestBlockingCount: number;
  bestWarningCount: number;
  converged: boolean;
  roundStartMs: number;
  roundStartedAt: string;
}

export interface AuditRoundCtx {
  round: number;
  maxRounds: number;
  team: AgentTeamPort;
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  roundTraces: RoundTrace[];
  state: LoopState;
  abortSignal?: AbortSignal | undefined;
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
}

export function buildStepViolationMap(
  rejectedStepIds: string[],
  groupedBlocking: ReadonlyMap<string, Violation[]>,
  warningViolations: Violation[]
): Map<string, Violation[]> {
  const map = new Map<string, Violation[]>();
  for (const stepId of rejectedStepIds) {
    const stepBlocking = groupedBlocking.get(stepId) ?? [];
    const stepWarnings = warningViolations.filter((w) => w.targetStepId === stepId);
    map.set(stepId, [...stepBlocking, ...stepWarnings]);
  }
  return map;
}

function updateBestPlan(params: {
  state: LoopState;
  blockingCount: number;
  warningCount: number;
  merged: Violation[];
}): void {
  const { state, blockingCount, warningCount, merged } = params;
  const isBetter =
    blockingCount < state.bestBlockingCount ||
    (blockingCount === state.bestBlockingCount && warningCount < state.bestWarningCount);
  if (!isBetter) return;
  state.bestPlan = state.currentPlan;
  state.bestViolations = merged;
  state.bestBlockingCount = blockingCount;
  state.bestWarningCount = warningCount;
}

function emitRoundTraceEvents(params: {
  ctx: AuditRoundCtx;
  trace: RoundTrace;
  merged: Violation[];
}): void {
  const ts = nowIso();
  emitEvent(params.ctx.onEvent, { type: "round", trace: params.trace, timestamp: ts });
  emitEvent(params.ctx.onEvent, {
    type: "violation",
    round: params.ctx.round,
    blockingCount: params.trace.blockingCount,
    warningCount: params.trace.warningCount,
    firewallDroppedCount: params.trace.firewallDroppedCount,
    violations: params.merged,
    timestamp: ts,
  });
}

function createRoundTrace(params: {
  ctx: AuditRoundCtx;
  blockingCount: number;
  warningCount: number;
  rejectedStepIds: string[];
  auditMeta: { detCount: number; llmFindingCount: number; firewallDroppedCount: number };
}): RoundTrace {
  const fallbackStepIds = [...new Set(params.ctx.state.fallbackStepIdsInCurrentRound)];
  return {
    round: params.ctx.round,
    startedAt: params.ctx.state.roundStartedAt,
    durationMs: Math.max(0, Date.now() - params.ctx.state.roundStartMs),
    deterministicViolationCount: params.auditMeta.detCount,
    llmFindingCount: params.auditMeta.llmFindingCount,
    firewallDroppedCount: params.auditMeta.firewallDroppedCount,
    blockingCount: params.blockingCount,
    warningCount: params.warningCount,
    rejectedStepIds: params.rejectedStepIds,
    reworkedStepIds: params.ctx.state.reworkedInCurrentRound,
    fallbackUsed: fallbackStepIds.length > 0,
    ...(fallbackStepIds.length > 0 ? { fallbackStepIds } : {}),
  };
}

interface RoundAuditMeta {
  detCount: number;
  llmFindingCount: number;
  firewallDroppedCount: number;
}

interface RecordedRoundSummary {
  blockingCount: number;
  warnings: Violation[];
  rejectedStepIds: string[];
  grouped: Map<string, Violation[]>;
}

export function recordRoundResults(
  ctx: AuditRoundCtx,
  merged: Violation[],
  auditMeta: RoundAuditMeta
): RecordedRoundSummary {
  const blocking = merged.filter((v) => v.severity === "blocking");
  const warnings = merged.filter((v) => v.severity === "warning");
  const { orderedStepIds: rejectedStepIds, grouped } = groupBlockingViolationsByStep(
    blocking,
    ctx.taskGraph
  );
  const trace = createRoundTrace({
    ctx,
    blockingCount: blocking.length,
    warningCount: warnings.length,
    rejectedStepIds,
    auditMeta,
  });
  ctx.roundTraces.push(trace);
  emitRoundTraceEvents({ ctx, trace, merged });
  updateBestPlan({
    state: ctx.state,
    blockingCount: blocking.length,
    warningCount: warnings.length,
    merged,
  });
  return { blockingCount: blocking.length, warnings, rejectedStepIds, grouped };
}

function buildDeadlineTrace(params: {
  ctx: Omit<AuditRoundCtx, "round" | "maxRounds" | "team">;
  violations: Violation[];
  blocking: Violation[];
  warnings: Violation[];
}): RoundTrace {
  const { ctx, violations, blocking, warnings } = params;
  const { orderedStepIds: rejectedStepIds } = groupBlockingViolationsByStep(
    blocking,
    ctx.taskGraph
  );
  const fallbackStepIds = [...new Set(ctx.state.fallbackStepIdsInCurrentRound)];
  return {
    round: 1,
    startedAt: ctx.state.roundStartedAt,
    durationMs: Math.max(0, Date.now() - ctx.state.roundStartMs),
    deterministicViolationCount: violations.length,
    llmFindingCount: 0,
    firewallDroppedCount: 0,
    blockingCount: blocking.length,
    warningCount: warnings.length,
    rejectedStepIds,
    reworkedStepIds: ctx.state.reworkedInCurrentRound,
    fallbackUsed: fallbackStepIds.length > 0,
    ...(fallbackStepIds.length > 0 ? { fallbackStepIds } : {}),
    deadlineExceeded: true,
  };
}

export function markDeadlineExceededOnTraces(
  ctx: Omit<AuditRoundCtx, "round" | "maxRounds" | "team">,
  violations: Violation[]
): void {
  const lastTrace = ctx.roundTraces.at(-1);
  if (lastTrace !== undefined) {
    lastTrace.deadlineExceeded = true;
    return;
  }
  const blocking = violations.filter((v) => v.severity === "blocking");
  const warnings = violations.filter((v) => v.severity === "warning");
  ctx.roundTraces.push(buildDeadlineTrace({ ctx, violations, blocking, warnings }));
  ctx.state.bestPlan = ctx.state.currentPlan;
  ctx.state.bestViolations = violations;
  ctx.state.converged = blocking.length === 0;
}
