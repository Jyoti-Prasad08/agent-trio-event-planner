import { classifyArchetype } from "../core/dates";
import type {
  EventInput,
  Plan,
  PlanResult,
  RoundTrace,
  TaskGraph,
  Violation,
} from "../core/schemas";
import { verifyPlan } from "../core/verifier";
import { type PlanStreamEvent, emitEvent, nowIso } from "./orchestratorHelpers";
import type { AgentTeamPort } from "./port";

function buildFallbackTrace(params: {
  roundNumber: number;
  startedAt: string;
  startMs: number;
  violations: Violation[];
  reason: string;
  deadlineExceeded?: boolean | undefined;
}): RoundTrace {
  const { roundNumber, startedAt, startMs, violations, reason, deadlineExceeded } = params;
  return {
    round: roundNumber,
    startedAt,
    durationMs: Math.max(0, Date.now() - startMs),
    deterministicViolationCount: violations.length,
    llmFindingCount: 0,
    firewallDroppedCount: 0,
    blockingCount: violations.filter((v) => v.severity === "blocking").length,
    warningCount: violations.filter((v) => v.severity === "warning").length,
    rejectedStepIds: [],
    reworkedStepIds: [],
    fallbackUsed: true,
    fallbackReason: reason,
    ...(deadlineExceeded ? { deadlineExceeded: true } : {}),
  };
}

function emitFallbackTraceEvents(args: {
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
  roundNumber: number;
  fallbackTrace: RoundTrace;
  blockingCount: number;
  violations: Violation[];
}): void {
  const ts = nowIso();
  emitEvent(args.onEvent, { type: "round", trace: args.fallbackTrace, timestamp: ts });
  emitEvent(args.onEvent, {
    type: "violation",
    round: args.roundNumber,
    blockingCount: args.blockingCount,
    warningCount: args.fallbackTrace.warningCount,
    firewallDroppedCount: 0,
    violations: args.violations,
    timestamp: ts,
  });
}

function buildTrackAPlanResult(args: {
  input: EventInput;
  today: string;
  startedAtMs: number;
  priorTraces: RoundTrace[];
  taskGraph: TaskGraph;
  plan: Plan;
  violations: Violation[];
  blocking: Violation[];
  fallbackTrace: RoundTrace;
}): PlanResult {
  return {
    input: args.input,
    archetype: classifyArchetype(args.input.eventType),
    today: args.today,
    mode: "fallback_track_a",
    taskGraph: args.taskGraph,
    plan: args.plan,
    violations: args.violations,
    unresolved: args.blocking,
    roundTraces: [...args.priorTraces, args.fallbackTrace],
    converged: args.blocking.length === 0,
    totalDurationMs: Math.max(0, Date.now() - args.startedAtMs),
  };
}

interface FinalizeFallbackParams {
  input: EventInput;
  today: string;
  reason: string;
  startedAtMs: number;
  fallbackStartMs: number;
  fallbackStartedAt: string;
  priorTraces: RoundTrace[];
  taskGraph: TaskGraph;
  plan: Plan;
  deadlineExceeded?: boolean | undefined;
  onEvent?: ((event: PlanStreamEvent) => void) | undefined;
}

function finalizeFallbackPlan(params: FinalizeFallbackParams): PlanResult {
  const violations = verifyPlan(params.input, params.plan, params.taskGraph, params.today);
  const blocking = violations.filter((v) => v.severity === "blocking");
  const roundNumber = params.priorTraces.length + 1;
  const fallbackTrace = buildFallbackTrace({
    roundNumber,
    startedAt: params.fallbackStartedAt,
    startMs: params.fallbackStartMs,
    violations,
    reason: params.reason,
    deadlineExceeded: params.deadlineExceeded,
  });
  emitFallbackTraceEvents({
    onEvent: params.onEvent,
    roundNumber,
    fallbackTrace,
    blockingCount: blocking.length,
    violations,
  });
  return buildTrackAPlanResult({ ...params, violations, blocking, fallbackTrace });
}

async function generateFallbackPlan(
  fallbackTeam: AgentTeamPort,
  input: EventInput,
  today: string
): Promise<{ taskGraph: TaskGraph; plan: Plan }> {
  const archetype = classifyArchetype(input.eventType);
  const graphRes = await fallbackTeam.planTaskGraph({ input, archetype, today });
  if (!graphRes.ok) throw new Error(graphRes.message);
  const stepIds = graphRes.taskGraph.steps
    .filter((s) => s.assignedTo === "workhorse")
    .map((s) => s.id);
  const execRes = await fallbackTeam.executeSteps({
    input,
    archetype,
    today,
    taskGraph: graphRes.taskGraph,
    stepIdsToRun: stepIds,
  });
  if (!execRes.ok) throw new Error(execRes.message);
  return { taskGraph: graphRes.taskGraph, plan: execRes.plan };
}

export async function runTrackAFallback(params: {
  fallbackTeam: AgentTeamPort;
  input: EventInput;
  today: string;
  reason: string;
  startedAtMs: number;
  priorTraces: RoundTrace[];
  deadlineExceeded?: boolean | undefined;
  onEvent?: ((event: PlanStreamEvent) => void) | undefined;
}): Promise<PlanResult> {
  const fallbackStartMs = Date.now();
  const fallbackStartedAt = nowIso();
  emitEvent(params.onEvent, {
    type: "stage",
    stage: "fallback",
    round: params.priorTraces.length + 1,
    message: `Switching to deterministic Track A fallback planner (${params.reason}).`,
    timestamp: fallbackStartedAt,
  });
  const { taskGraph, plan } = await generateFallbackPlan(
    params.fallbackTeam,
    params.input,
    params.today
  );
  return finalizeFallbackPlan({ ...params, fallbackStartMs, fallbackStartedAt, taskGraph, plan });
}
