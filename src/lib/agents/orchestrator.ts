import { classifyArchetype } from "../core/dates";
import type { EventInput, PlanResult, RoundTrace, TaskGraph } from "../core/schemas";
import type { LlmClient } from "../llm/types";
import { DeadlineExceededError, withDeadline } from "../server/deadline";
import { createGeminiTeam } from "./geminiTeam";
import {
  type FinalizeContext,
  type TrioProgress,
  buildFinalTrioResult,
  finalizeOnDeadline,
} from "./orchestratorDeadline";
import { type PlanStreamEvent, runTrackAFallback } from "./orchestratorHelpers";
import { type LoopState, prepareInitialDraft, runSingleAuditRound } from "./orchestratorRound";
import type { AgentTeamPort } from "./port";
import { createRulesTeam } from "./rulesTeam";

export type { PlanStreamEvent, PlanStreamStage } from "./orchestratorHelpers";

const DEFAULT_RUN_DEADLINE_MS = 75_000;

export interface RunAgentTrioParams {
  input: EventInput;
  today: string;
  client?: LlmClient | undefined;
  team?: AgentTeamPort | undefined;
  fallbackTeam?: AgentTeamPort | undefined;
  simulateOutage?: boolean | undefined;
  maxRounds?: number | undefined;
  runDeadlineMs?: number | undefined;
  onEvent?: ((event: PlanStreamEvent) => void) | undefined;
}

type LoopOutcome = { ok: true } | { ok: false; reason: string };

function resolvePrimaryTeam(
  params: RunAgentTrioParams,
  fallbackTeam: AgentTeamPort
): AgentTeamPort {
  if (params.team !== undefined) return params.team;
  return params.client !== undefined ? createGeminiTeam(params.client) : fallbackTeam;
}

function createInitialLoopState(
  draft: Extract<Awaited<ReturnType<typeof prepareInitialDraft>>, { ok: true }>
): LoopState {
  return {
    currentPlan: draft.plan,
    reworkedInCurrentRound: [],
    fallbackStepIdsInCurrentRound: [...draft.fallbackStepIds],
    bestPlan: draft.plan,
    bestViolations: [],
    bestBlockingCount: Number.POSITIVE_INFINITY,
    bestWarningCount: Number.POSITIVE_INFINITY,
    converged: false,
    roundStartMs: draft.roundStartMs,
    roundStartedAt: draft.roundStartedAt,
  };
}

async function runAuditLoop(params: {
  maxRounds: number;
  primaryTeam: AgentTeamPort;
  input: EventInput;
  archetype: ReturnType<typeof classifyArchetype>;
  today: string;
  taskGraph: TaskGraph;
  roundTraces: RoundTrace[];
  state: LoopState;
  abortSignal: AbortSignal;
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
}): Promise<LoopOutcome> {
  for (let round = 1; round <= params.maxRounds; round += 1) {
    if (params.abortSignal.aborted) return { ok: false, reason: "run_deadline_exceeded" };
    const outcome = await runSingleAuditRound({ ...params, round, team: params.primaryTeam });
    if (!outcome.ok) return { ok: false, reason: outcome.reason };
    if (outcome.done) break;
  }
  return { ok: true };
}

function handleFailure(args: {
  ctx: FinalizeContext;
  progress: TrioProgress;
  abortSignal: AbortSignal;
  reason: string;
}): Promise<PlanResult> {
  if (args.abortSignal.aborted) {
    return finalizeOnDeadline(args.ctx, args.progress);
  }
  return runTrackAFallback({
    fallbackTeam: args.ctx.fallbackTeam,
    input: args.ctx.input,
    today: args.ctx.today,
    reason: args.reason,
    startedAtMs: args.ctx.startedAtMs,
    priorTraces: args.progress.roundTraces,
    onEvent: args.ctx.onEvent,
  });
}

interface BoundedTrioArgs {
  params: RunAgentTrioParams;
  ctx: FinalizeContext;
  progress: TrioProgress;
  abortSignal: AbortSignal;
}

async function runBoundedTrio(args: BoundedTrioArgs): Promise<PlanResult> {
  const { params, ctx, progress, abortSignal } = args;
  const archetype = classifyArchetype(params.input.eventType);
  const draft = await prepareInitialDraft({ ...ctx, archetype, abortSignal });
  if (!draft.ok) return handleFailure({ ctx, progress, abortSignal, reason: draft.reason });
  progress.taskGraph = draft.taskGraph;
  progress.state = createInitialLoopState(draft);
  const loopRes = await runAuditLoop({
    ...ctx,
    archetype,
    maxRounds: Math.max(1, params.maxRounds ?? 3),
    taskGraph: draft.taskGraph,
    roundTraces: progress.roundTraces,
    state: progress.state,
    abortSignal,
  });
  if (!loopRes.ok) return handleFailure({ ctx, progress, abortSignal, reason: loopRes.reason });
  return buildFinalTrioResult({
    input: params.input,
    today: params.today,
    mode: ctx.primaryTeam.mode,
    taskGraph: draft.taskGraph,
    state: progress.state,
    roundTraces: progress.roundTraces,
    startedAtMs: ctx.startedAtMs,
  });
}

async function executeDraftAndAudit(
  params: RunAgentTrioParams,
  ctx: FinalizeContext
): Promise<PlanResult> {
  const progress: TrioProgress = { roundTraces: [] };
  const deadlineMs = Math.max(1, params.runDeadlineMs ?? DEFAULT_RUN_DEADLINE_MS);
  try {
    return await withDeadline(deadlineMs, undefined, (abortSignal) =>
      runBoundedTrio({ params, ctx, progress, abortSignal })
    );
  } catch (err) {
    if (err instanceof DeadlineExceededError) return finalizeOnDeadline(ctx, progress);
    throw err;
  }
}

/**
 * Orchestrates Mastermind -> Workhorse -> Devil's Advocate (+ firewall & monotonic merge)
 * -> targeted rework up to maxRounds (default 3) under a hard run deadline, with Track A fallback.
 */
export async function runAgentTrio(params: RunAgentTrioParams): Promise<PlanResult> {
  const startedAtMs = Date.now();
  const fallbackTeam = params.fallbackTeam ?? createRulesTeam();
  if (params.simulateOutage) {
    return runTrackAFallback({
      fallbackTeam,
      input: params.input,
      today: params.today,
      reason: "simulated_outage",
      startedAtMs,
      priorTraces: [],
      onEvent: params.onEvent,
    });
  }
  const primaryTeam = resolvePrimaryTeam(params, fallbackTeam);
  return executeDraftAndAudit(params, {
    input: params.input,
    today: params.today,
    primaryTeam,
    fallbackTeam,
    startedAtMs,
    onEvent: params.onEvent,
  });
}
