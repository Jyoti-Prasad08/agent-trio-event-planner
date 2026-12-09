import { validateTaskGraphDag } from "../core/dag";
import {
  type Archetype,
  type Deliverable,
  type EventInput,
  type Plan,
  type TaskGraph,
  type TaskStep,
  WorkhorseResponseSchema,
  type WorkhorseResolution,
  type WorkhorseStepResult,
} from "../core/schemas";
import type { LlmCallResult, LlmClient, LlmFailureReason } from "../llm/types";
import { WORKHORSE_SYSTEM_PROMPT, buildSharedContextBlock } from "./prompts";
import {
  type WorkhorseViolationsInput,
  buildWorkhorseStepPrompt,
  clonePlan,
  countDeliverableSteps,
  getViolationsForStep,
  mergeStepDeliverable,
} from "./workhorseHelpers";

export type { WorkhorseViolationsInput };

export interface ExecuteWorkhorseStepsParams {
  client: LlmClient;
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  stepIdsToRun: string[];
  existingPlan?: Plan | undefined;
  violationsForSteps?: WorkhorseViolationsInput | undefined;
  abortSignal?: AbortSignal | undefined;
}

export type WorkhorseResult =
  | {
      ok: true;
      plan: Plan;
      executedStepIds: string[];
      resolutions: WorkhorseResolution[];
      attempts: number;
      fallbackStepIds?: string[] | undefined;
    }
  | {
      ok: false;
      reason: LlmFailureReason | "invalid_task_graph_dag";
      message: string;
      attempts: number;
    };

interface LayerMergeTarget {
  workingPlan: Plan;
  deliverableCounts: ReadonlyMap<Deliverable, number>;
  executedStepIds: string[];
  resolutions: WorkhorseResolution[];
}

interface LayerExecContext extends LayerMergeTarget {
  client: LlmClient;
  sharedContext: string;
  violationsForSteps: WorkhorseViolationsInput | undefined;
  abortSignal?: AbortSignal | undefined;
}

async function runSingleStepInLayer(step: TaskStep, layerInputPlan: Plan, ctx: LayerExecContext) {
  const prompt = buildWorkhorseStepPrompt({
    sharedContext: ctx.sharedContext,
    step,
    workingPlan: layerInputPlan,
    stepViolations: getViolationsForStep(ctx.violationsForSteps, step.id),
  });
  const llmRes = await ctx.client.generateStructured({
    systemInstruction: WORKHORSE_SYSTEM_PROMPT,
    prompt,
    schema: WorkhorseResponseSchema,
    temperature: 0.4,
    abortSignal: ctx.abortSignal,
  });
  return { step, llmRes };
}

function applySingleStepOutcome(
  step: TaskStep,
  llmRes: Extract<LlmCallResult<{ stepResults: WorkhorseStepResult[] }>, { ok: true }>,
  target: LayerMergeTarget
): void {
  const matched =
    llmRes.data.stepResults.find((r) => r.stepId === step.id) ?? llmRes.data.stepResults[0];
  if (matched) {
    mergeStepDeliverable({
      plan: target.workingPlan,
      deliverable: step.deliverable,
      stepResult: matched,
      multiStepForDeliverable: (target.deliverableCounts.get(step.deliverable) ?? 0) > 1,
    });
    if (matched.resolutions?.length) {
      target.resolutions.push(...matched.resolutions);
    }
  }
  target.executedStepIds.push(step.id);
}

function applyLayerCalls(
  calls: { step: TaskStep; llmRes: LlmCallResult<{ stepResults: WorkhorseStepResult[] }> }[],
  target: LayerMergeTarget
): { ok: true; attempts: number } | { ok: false; failure: WorkhorseResult } {
  let attempts = 0;
  for (const { llmRes } of calls) {
    attempts += llmRes.attempts;
    if (!llmRes.ok) {
      const { reason, message } = llmRes;
      return { ok: false, failure: { ok: false, reason, message, attempts } };
    }
  }
  for (const { step, llmRes } of calls) {
    if (llmRes.ok) applySingleStepOutcome(step, llmRes, target);
  }
  return { ok: true, attempts };
}

async function runWorkhorseLayer(
  stepsInLayer: TaskStep[],
  ctx: LayerExecContext
): Promise<{ ok: true; attempts: number } | { ok: false; failure: WorkhorseResult }> {
  const layerInputPlan = clonePlan(ctx.workingPlan);
  const calls = await Promise.all(
    stepsInLayer.map((step) => runSingleStepInLayer(step, layerInputPlan, ctx))
  );
  return applyLayerCalls(calls, ctx);
}

async function executeLayersSequential(
  layers: TaskStep[][],
  targetSteps: ReadonlySet<string>,
  ctx: LayerExecContext
): Promise<{ ok: true; attempts: number } | { ok: false; failure: WorkhorseResult }> {
  let attempts = 0;
  for (const layer of layers) {
    const stepsInLayer = layer.filter((s) => s.assignedTo === "workhorse" && targetSteps.has(s.id));
    if (stepsInLayer.length === 0) continue;
    const outcome = await runWorkhorseLayer(stepsInLayer, ctx);
    if (!outcome.ok) {
      return {
        ok: false,
        failure: { ...outcome.failure, attempts: attempts + outcome.failure.attempts },
      };
    }
    attempts += outcome.attempts;
  }
  return { ok: true, attempts };
}

function buildLayerExecContext(params: ExecuteWorkhorseStepsParams): LayerExecContext {
  return {
    client: params.client,
    sharedContext: buildSharedContextBlock(params.input, params.archetype, params.today),
    workingPlan: clonePlan(params.existingPlan),
    violationsForSteps: params.violationsForSteps,
    deliverableCounts: countDeliverableSteps(params.taskGraph),
    executedStepIds: [],
    resolutions: [],
    abortSignal: params.abortSignal,
  };
}

/**
 * Executes the requested Workhorse steps grouped into topological DAG layers,
 * running independent steps within each layer concurrently via Promise.all().
 */
export async function executeWorkhorseSteps(
  params: ExecuteWorkhorseStepsParams
): Promise<WorkhorseResult> {
  const dag = validateTaskGraphDag(params.taskGraph);
  if (!dag.valid) {
    return {
      ok: false,
      reason: "invalid_task_graph_dag",
      message: `Cannot execute Workhorse on invalid TaskGraph: ${dag.errors.join("; ")}`,
      attempts: 0,
    };
  }
  const ctx = buildLayerExecContext(params);
  const res = await executeLayersSequential(dag.layers, new Set(params.stepIdsToRun), ctx);
  if (!res.ok) return res.failure;
  return {
    ok: true,
    plan: ctx.workingPlan,
    executedStepIds: ctx.executedStepIds,
    resolutions: ctx.resolutions,
    attempts: res.attempts,
  };
}
