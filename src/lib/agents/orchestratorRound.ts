import type { Archetype, EventInput, Plan, TaskGraph, Violation } from "../core/schemas";
import { verifyPlan } from "../core/verifier";
import { type PlanStreamEvent, emitEvent, nowIso } from "./orchestratorHelpers";
import {
  type AuditRoundCtx,
  type LoopState,
  buildStepViolationMap,
  recordRoundResults,
} from "./orchestratorTrace";
import type { AgentTeamPort } from "./port";

export type { AuditRoundCtx, LoopState };

type StepOutcome = { ok: true; done: boolean } | { ok: false; reason: string };
type ReworkOutcome = { ok: true } | { ok: false; reason: string };
type WorkhorseInitOutcome =
  | {
      ok: true;
      plan: Plan;
      fallbackStepIds: string[];
      roundStartMs: number;
      roundStartedAt: string;
    }
  | { ok: false; reason: string };

export type DraftOutcome =
  | {
      ok: true;
      taskGraph: TaskGraph;
      plan: Plan;
      fallbackStepIds: string[];
      roundStartMs: number;
      roundStartedAt: string;
    }
  | { ok: false; reason: string };

function emitStageMsg(params: {
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
  stage: "mastermind" | "workhorse" | "rework";
  message: string;
  timestamp: string;
  round?: number;
}): void {
  emitEvent(params.onEvent, {
    type: "stage",
    stage: params.stage,
    message: params.message,
    timestamp: params.timestamp,
    ...(params.round !== undefined ? { round: params.round } : {}),
  });
}

function applyReworkOutcome(
  state: LoopState,
  rejectedStepIds: string[],
  rework: { plan: Plan; fallbackStepIds?: string[] | undefined }
): ReworkOutcome {
  state.currentPlan = rework.plan;
  state.reworkedInCurrentRound = [...rejectedStepIds];
  state.fallbackStepIdsInCurrentRound = [...(rework.fallbackStepIds ?? [])];
  return { ok: true };
}

async function runReworkStep(params: {
  ctx: AuditRoundCtx;
  rejectedStepIds: string[];
  grouped: ReadonlyMap<string, Violation[]>;
  warnings: Violation[];
}): Promise<ReworkOutcome> {
  const { ctx, rejectedStepIds, grouped, warnings } = params;
  ctx.state.roundStartMs = Date.now();
  ctx.state.roundStartedAt = nowIso();
  const message = `Workhorse is reworking ${String(rejectedStepIds.length)} targeted step(s): ${rejectedStepIds.join(", ")}.`;
  emitStageMsg({
    onEvent: ctx.onEvent,
    stage: "rework",
    round: ctx.round + 1,
    timestamp: ctx.state.roundStartedAt,
    message,
  });
  const rework = await ctx.team.executeSteps({
    ...ctx,
    stepIdsToRun: rejectedStepIds,
    existingPlan: ctx.state.currentPlan,
    violationsForSteps: buildStepViolationMap(rejectedStepIds, grouped, warnings),
  });
  return rework.ok
    ? applyReworkOutcome(ctx.state, rejectedStepIds, rework)
    : { ok: false, reason: rework.reason };
}

async function auditCurrentCandidate(ctx: AuditRoundCtx, detViolations: Violation[]) {
  emitEvent(ctx.onEvent, {
    type: "stage",
    stage: "devils_advocate",
    round: ctx.round,
    message: `Auditing Round ${String(ctx.round)} candidate plan with deterministic verifier and Devil's Advocate.`,
    timestamp: nowIso(),
  });
  return ctx.team.auditPlan({
    input: ctx.input,
    archetype: ctx.archetype,
    today: ctx.today,
    taskGraph: ctx.taskGraph,
    plan: ctx.state.currentPlan,
    deterministicViolations: detViolations,
    abortSignal: ctx.abortSignal,
  });
}

function shouldStopAuditLoop(ctx: AuditRoundCtx, rejectedStepIds: string[]): boolean {
  return (
    ctx.round >= ctx.maxRounds || rejectedStepIds.length === 0 || Boolean(ctx.abortSignal?.aborted)
  );
}

export async function runSingleAuditRound(ctx: AuditRoundCtx): Promise<StepOutcome> {
  const detViolations = verifyPlan(ctx.input, ctx.state.currentPlan, ctx.taskGraph, ctx.today);
  const daRes = await auditCurrentCandidate(ctx, detViolations);
  if (!daRes.ok) return { ok: false, reason: daRes.reason };
  if (daRes.fallbackStepIds?.length) {
    ctx.state.fallbackStepIdsInCurrentRound.push(...daRes.fallbackStepIds);
  }
  const summary = recordRoundResults(ctx, daRes.mergedViolations, {
    detCount: detViolations.length,
    llmFindingCount: daRes.llmFindingCount,
    firewallDroppedCount: daRes.firewallDroppedCount,
  });
  if (summary.blockingCount === 0) {
    ctx.state.converged = true;
    return { ok: true, done: true };
  }
  if (shouldStopAuditLoop(ctx, summary.rejectedStepIds)) {
    return { ok: true, done: true };
  }
  const reworkRes = await runReworkStep({ ctx, ...summary });
  return reworkRes.ok ? { ok: true, done: false } : reworkRes;
}

interface InitialDraftParams {
  primaryTeam: AgentTeamPort;
  input: EventInput;
  archetype: Archetype;
  today: string;
  abortSignal?: AbortSignal | undefined;
  onEvent: ((event: PlanStreamEvent) => void) | undefined;
}

async function runWorkhorseInitialSteps(
  params: InitialDraftParams & { taskGraph: TaskGraph }
): Promise<WorkhorseInitOutcome> {
  const stepIds = params.taskGraph.steps
    .filter((s) => s.assignedTo === "workhorse")
    .map((s) => s.id);
  const roundStartMs = Date.now();
  const roundStartedAt = nowIso();
  const message = `Workhorse is executing ${String(stepIds.length)} step(s) across topological DAG layers.`;
  emitStageMsg({
    onEvent: params.onEvent,
    stage: "workhorse",
    round: 1,
    timestamp: roundStartedAt,
    message,
  });
  const wh = await params.primaryTeam.executeSteps({ ...params, stepIdsToRun: stepIds });
  if (!wh.ok) return { ok: false, reason: wh.reason };
  return {
    ok: true,
    plan: wh.plan,
    fallbackStepIds: wh.fallbackStepIds ?? [],
    roundStartMs,
    roundStartedAt,
  };
}

export async function prepareInitialDraft(params: InitialDraftParams): Promise<DraftOutcome> {
  emitStageMsg({
    onEvent: params.onEvent,
    stage: "mastermind",
    timestamp: nowIso(),
    message: "Mastermind is decomposing the event brief into a dependency-aware TaskGraph.",
  });
  const mm = await params.primaryTeam.planTaskGraph(params);
  if (!mm.ok) return { ok: false, reason: mm.reason };
  const whRes = await runWorkhorseInitialSteps({ ...params, taskGraph: mm.taskGraph });
  return whRes.ok ? { ...whRes, taskGraph: mm.taskGraph } : whRes;
}
