import { validateTaskGraphDag } from "../core/dag";
import type { Deliverable, Plan, TaskStep, WorkhorseResolution } from "../core/schemas";
import type { DevilsAdvocateResult } from "./devilsAdvocate";
import type { AgentTeamPort, AuditPlanParams, ExecuteStepsParams } from "./port";
import type { WorkhorseResult } from "./workhorse";
import { clonePlan } from "./workhorseHelpers";

type StepFailure = Extract<WorkhorseResult, { ok: false }>;

interface FallbackExecState {
  workingPlan: Plan;
  executedStepIds: string[];
  fallbackStepIds: string[];
  resolutions: WorkhorseResolution[];
  attempts: number;
  primarySuccessCount: number;
  lastFailure: StepFailure | null;
}

function copyDeliverableArray(target: Plan, source: Plan, deliverable: Deliverable): void {
  if (deliverable === "schedule") {
    target.schedule = source.schedule.map((item) => ({ ...item }));
  } else if (deliverable === "budget") {
    target.budget = source.budget.map((item) => ({ ...item }));
  } else if (deliverable === "checklist") {
    target.checklist = source.checklist.map((item) => ({
      ...item,
      dependsOn: [...item.dependsOn],
    }));
  }
}

function applyStepResult(args: {
  state: FallbackExecState;
  step: TaskStep;
  res: Extract<WorkhorseResult, { ok: true }>;
  isFallback: boolean;
}): void {
  const { state, step, res, isFallback } = args;
  copyDeliverableArray(state.workingPlan, res.plan, step.deliverable);
  state.executedStepIds.push(step.id);
  state.resolutions.push(...res.resolutions);
  if (isFallback) {
    state.fallbackStepIds.push(step.id);
  } else {
    state.primarySuccessCount += 1;
  }
}

async function runFallbackForStep(args: {
  fallbackTeam: AgentTeamPort;
  params: ExecuteStepsParams;
  step: TaskStep;
  state: FallbackExecState;
}): Promise<WorkhorseResult> {
  const { fallbackTeam, params, step, state } = args;
  const fbRes = await fallbackTeam.executeSteps({
    ...params,
    stepIdsToRun: [step.id],
    existingPlan: clonePlan(state.workingPlan),
  });
  state.attempts += fbRes.attempts;
  if (fbRes.ok) {
    applyStepResult({ state, step, res: fbRes, isFallback: true });
  }
  return fbRes;
}

async function handleLayerOutcomes(args: {
  outcomes: { step: TaskStep; res: WorkhorseResult }[];
  fallbackTeam: AgentTeamPort;
  params: ExecuteStepsParams;
  state: FallbackExecState;
}): Promise<StepFailure | null> {
  const { outcomes, fallbackTeam, params, state } = args;
  for (const { step, res } of outcomes) {
    state.attempts += res.attempts;
    if (res.ok) {
      applyStepResult({ state, step, res, isFallback: false });
      continue;
    }
    state.lastFailure = res;
    if (params.abortSignal?.aborted) return res;
    const fb = await runFallbackForStep({ fallbackTeam, params, step, state });
    if (!fb.ok) return fb;
  }
  return null;
}

async function runLayerWithFallback(args: {
  primaryTeam: AgentTeamPort;
  fallbackTeam: AgentTeamPort;
  params: ExecuteStepsParams;
  stepsInLayer: TaskStep[];
  state: FallbackExecState;
}): Promise<StepFailure | null> {
  const { primaryTeam, fallbackTeam, params, stepsInLayer, state } = args;
  const layerPlanSnapshot = clonePlan(state.workingPlan);
  const outcomes = await Promise.all(
    stepsInLayer.map(async (step) => ({
      step,
      res: await primaryTeam.executeSteps({
        ...params,
        stepIdsToRun: [step.id],
        existingPlan: layerPlanSnapshot,
      }),
    }))
  );
  return handleLayerOutcomes({ outcomes, fallbackTeam, params, state });
}

function createInitialExecState(existingPlan?: Plan): FallbackExecState {
  return {
    workingPlan: clonePlan(existingPlan),
    executedStepIds: [],
    fallbackStepIds: [],
    resolutions: [],
    attempts: 0,
    primarySuccessCount: 0,
    lastFailure: null,
  };
}

function finalizeFallbackExec(state: FallbackExecState): WorkhorseResult {
  if (state.primarySuccessCount === 0 && state.lastFailure !== null) return state.lastFailure;
  return {
    ok: true,
    plan: state.workingPlan,
    executedStepIds: state.executedStepIds,
    resolutions: state.resolutions,
    attempts: state.attempts,
    ...(state.fallbackStepIds.length > 0 ? { fallbackStepIds: state.fallbackStepIds } : {}),
  };
}

async function executeWithPerStepFallback(
  primaryTeam: AgentTeamPort,
  fallbackTeam: AgentTeamPort,
  params: ExecuteStepsParams
): Promise<WorkhorseResult> {
  const dag = validateTaskGraphDag(params.taskGraph);
  if (!dag.valid) return primaryTeam.executeSteps(params);
  const targetIds = new Set(params.stepIdsToRun);
  const state = createInitialExecState(params.existingPlan);
  for (const layer of dag.layers) {
    const stepsInLayer = layer.filter((s) => s.assignedTo === "workhorse" && targetIds.has(s.id));
    if (stepsInLayer.length === 0) continue;
    const fail = await runLayerWithFallback({
      primaryTeam,
      fallbackTeam,
      params,
      stepsInLayer,
      state,
    });
    if (fail) return fail;
  }
  return finalizeFallbackExec(state);
}

async function auditWithStepFallback(
  primaryTeam: AgentTeamPort,
  fallbackTeam: AgentTeamPort,
  params: AuditPlanParams
): Promise<DevilsAdvocateResult> {
  const res = await primaryTeam.auditPlan(params);
  if (res.ok || params.abortSignal?.aborted) {
    return res;
  }
  const fbRes = await fallbackTeam.auditPlan(params);
  if (!fbRes.ok) {
    return fbRes;
  }
  const auditStepId =
    params.taskGraph.steps.find((s) => s.deliverable === "audit")?.id ?? "step-audit";
  return {
    ...fbRes,
    attempts: res.attempts + fbRes.attempts,
    fallbackStepIds: [auditStepId],
  };
}

/**
 * Decorates an AgentTeamPort with per-step graceful fallback to Track A rulesTeam.
 * Preserves successful AI steps and marks fallbackStepIds for mixed-mode attribution,
 * while propagating full failure only if Mastermind or every step fails.
 */
export function withFallback(
  primaryTeam: AgentTeamPort,
  fallbackTeam: AgentTeamPort
): AgentTeamPort {
  return {
    mode: primaryTeam.mode,
    planTaskGraph: (params) => primaryTeam.planTaskGraph(params),
    executeSteps: (params) => executeWithPerStepFallback(primaryTeam, fallbackTeam, params),
    auditPlan: (params) => auditWithStepFallback(primaryTeam, fallbackTeam, params),
  };
}
