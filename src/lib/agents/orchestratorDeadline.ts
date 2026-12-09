import { classifyArchetype } from "../core/dates";
import type { EventInput, PlanMode, PlanResult, RoundTrace, TaskGraph } from "../core/schemas";
import { verifyPlan } from "../core/verifier";
import { runTrackAFallback } from "./fallbackRunner";
import type { PlanStreamEvent } from "./orchestratorHelpers";
import { type LoopState, markDeadlineExceededOnTraces } from "./orchestratorTrace";
import type { AgentTeamPort } from "./port";

export interface TrioProgress {
  taskGraph?: TaskGraph | undefined;
  state?: LoopState | undefined;
  roundTraces: RoundTrace[];
}

export interface FinalizeContext {
  input: EventInput;
  today: string;
  primaryTeam: AgentTeamPort;
  fallbackTeam: AgentTeamPort;
  startedAtMs: number;
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
}

export function buildFinalTrioResult(args: {
  input: EventInput;
  today: string;
  mode: PlanMode;
  taskGraph: TaskGraph;
  state: LoopState;
  roundTraces: RoundTrace[];
  startedAtMs: number;
}): PlanResult {
  const hasMixed = args.roundTraces.some((t) => (t.fallbackStepIds?.length ?? 0) > 0);
  return {
    input: args.input,
    archetype: classifyArchetype(args.input.eventType),
    today: args.today,
    mode: hasMixed ? "mixed" : args.mode,
    taskGraph: args.taskGraph,
    plan: args.state.bestPlan,
    violations: args.state.bestViolations,
    unresolved: args.state.converged
      ? []
      : args.state.bestViolations.filter((v) => v.severity === "blocking"),
    roundTraces: args.roundTraces,
    converged: args.state.converged,
    totalDurationMs: Math.max(0, Date.now() - args.startedAtMs),
  };
}

function buildDeadlineDraftFallback(
  ctx: FinalizeContext,
  progress: TrioProgress
): Promise<PlanResult> {
  return runTrackAFallback({
    fallbackTeam: ctx.fallbackTeam,
    input: ctx.input,
    today: ctx.today,
    reason: "run_deadline_exceeded",
    startedAtMs: ctx.startedAtMs,
    priorTraces: progress.roundTraces,
    deadlineExceeded: true,
    onEvent: ctx.onEvent,
  });
}

function finalizeCompletedDraftOnDeadline(args: {
  ctx: FinalizeContext;
  taskGraph: TaskGraph;
  state: LoopState;
  roundTraces: RoundTrace[];
}): PlanResult {
  const { ctx, taskGraph, state, roundTraces } = args;
  const violations =
    roundTraces.length === 0
      ? verifyPlan(ctx.input, state.currentPlan, taskGraph, ctx.today)
      : state.bestViolations;
  const archetype = classifyArchetype(ctx.input.eventType);
  markDeadlineExceededOnTraces({ ...ctx, archetype, taskGraph, roundTraces, state }, violations);
  return buildFinalTrioResult({
    input: ctx.input,
    today: ctx.today,
    mode: ctx.primaryTeam.mode,
    taskGraph,
    state,
    roundTraces,
    startedAtMs: ctx.startedAtMs,
  });
}

export function finalizeOnDeadline(
  ctx: FinalizeContext,
  progress: TrioProgress
): Promise<PlanResult> {
  if (progress.state === undefined || progress.taskGraph === undefined) {
    return buildDeadlineDraftFallback(ctx, progress);
  }
  return Promise.resolve(
    finalizeCompletedDraftOnDeadline({
      ctx,
      taskGraph: progress.taskGraph,
      state: progress.state,
      roundTraces: progress.roundTraces,
    })
  );
}
