import { validateTaskGraphDag } from "../core/dag";
import {
  type Archetype,
  type Deliverable,
  type EventInput,
  type Plan,
  type TaskGraph,
  type TaskStep,
  type Violation,
  WorkhorseResponseSchema,
  type WorkhorseResolution,
  type WorkhorseStepResult,
} from "../core/schemas";
import type { LlmClient, LlmFailureReason } from "../llm/types";
import { buildSharedContextBlock, WORKHORSE_SYSTEM_PROMPT } from "./prompts";

export type WorkhorseViolationsInput =
  | ReadonlyMap<string, Violation[]>
  | Readonly<Record<string, Violation[]>>
  | Violation[];

export interface ExecuteWorkhorseStepsParams {
  client: LlmClient;
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  stepIdsToRun: string[];
  existingPlan?: Plan;
  violationsForSteps?: WorkhorseViolationsInput;
}

export type WorkhorseResult =
  | {
      ok: true;
      plan: Plan;
      executedStepIds: string[];
      resolutions: WorkhorseResolution[];
      attempts: number;
    }
  | {
      ok: false;
      reason: LlmFailureReason | "invalid_task_graph_dag";
      message: string;
      attempts: number;
    };

function clonePlan(plan?: Plan): Plan {
  if (!plan) {
    return {
      schedule: [],
      budget: [],
      checklist: [],
    };
  }
  return {
    schedule: plan.schedule.map((item) => ({ ...item })),
    budget: plan.budget.map((item) => ({ ...item })),
    checklist: plan.checklist.map((item) => ({
      ...item,
      dependsOn: [...item.dependsOn],
    })),
  };
}

function getViolationsForStep(
  violationsForSteps: WorkhorseViolationsInput | undefined,
  stepId: string
): Violation[] {
  if (!violationsForSteps) {
    return [];
  }
  if (Array.isArray(violationsForSteps)) {
    return violationsForSteps.filter((v) => v.targetStepId === stepId);
  }
  if (violationsForSteps instanceof Map) {
    return violationsForSteps.get(stepId) ?? [];
  }
  const record = violationsForSteps as Record<string, Violation[] | undefined>;
  return record[stepId] ?? [];
}

function upsertById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const result = existing.map((item) => ({ ...item }));
  const indexById = new Map<string, number>();
  result.forEach((item, idx) => {
    indexById.set(item.id, idx);
  });

  for (const item of incoming) {
    const existingIdx = indexById.get(item.id);
    if (existingIdx !== undefined) {
      result[existingIdx] = item;
    } else {
      indexById.set(item.id, result.length);
      result.push(item);
    }
  }

  return result;
}

function buildWorkhorseStepPrompt(params: {
  sharedContext: string;
  step: TaskStep;
  workingPlan: Plan;
  stepViolations: Violation[];
}): string {
  const { sharedContext, step, workingPlan, stepViolations } = params;
  const isRework = stepViolations.length > 0;

  const lines: string[] = [
    sharedContext,
    "",
    "ASSIGNED STEP:",
    JSON.stringify(
      {
        stepId: step.id,
        title: step.title,
        deliverable: step.deliverable,
        priority: step.priority,
        dependsOn: step.dependsOn,
        constraints: step.constraints,
      },
      null,
      2
    ),
  ];

  const hasPlanContext =
    workingPlan.budget.length > 0 ||
    workingPlan.schedule.length > 0 ||
    workingPlan.checklist.length > 0;

  if (hasPlanContext) {
    lines.push("", "CURRENT PLAN CONTEXT (preserve existing item IDs):");
    lines.push(JSON.stringify(workingPlan, null, 2));
  }

  if (isRework) {
    lines.push(
      "",
      "REWORK MODE — VIOLATIONS TO RESOLVE FOR THIS STEP:",
      JSON.stringify(
        stepViolations.map((v) => ({
          violationId: v.id,
          severity: v.severity,
          rule: v.rule,
          itemIds: v.itemIds,
          message: v.message,
          suggestedFix: v.suggestedFix,
        })),
        null,
        2
      ),
      "",
      `Return the complete updated "${step.deliverable}" array for step "${step.id}", keeping unchanged item IDs intact and fixing every violation listed above.`,
      'Include "resolutions" mapping each violationId to a one-sentence description of the change.'
    );
  } else {
    lines.push(
      "",
      `Produce ONLY the "${step.deliverable}" deliverable array for step "${step.id}" inside stepResults (with stepId: "${step.id}"). Omit unrelated deliverable arrays.`
    );
  }

  return lines.join("\n");
}

function extractMatchingStepResult(
  stepResults: WorkhorseStepResult[],
  stepId: string
): WorkhorseStepResult | undefined {
  return stepResults.find((r) => r.stepId === stepId) ?? stepResults[0];
}

function mergeStepDeliverable(params: {
  plan: Plan;
  deliverable: Deliverable;
  stepResult: WorkhorseStepResult;
  multiStepForDeliverable: boolean;
}): void {
  const { plan, deliverable, stepResult, multiStepForDeliverable } = params;

  if (deliverable === "schedule" && stepResult.schedule && stepResult.schedule.length > 0) {
    plan.schedule = multiStepForDeliverable
      ? upsertById(plan.schedule, stepResult.schedule)
      : stepResult.schedule.map((item) => ({ ...item }));
    return;
  }

  if (deliverable === "budget" && stepResult.budget && stepResult.budget.length > 0) {
    plan.budget = multiStepForDeliverable
      ? upsertById(plan.budget, stepResult.budget)
      : stepResult.budget.map((item) => ({ ...item }));
    return;
  }

  if (deliverable === "checklist" && stepResult.checklist && stepResult.checklist.length > 0) {
    plan.checklist = multiStepForDeliverable
      ? upsertById(plan.checklist, stepResult.checklist)
      : stepResult.checklist.map((item) => ({
          ...item,
          dependsOn: [...item.dependsOn],
        }));
  }
}

/**
 * Executes the requested Workhorse steps grouped into topological DAG layers,
 * running independent steps within each layer concurrently via Promise.all().
 * Preserves unchanged sections and item IDs during targeted rework.
 */
export async function executeWorkhorseSteps(
  params: ExecuteWorkhorseStepsParams
): Promise<WorkhorseResult> {
  const dagValidation = validateTaskGraphDag(params.taskGraph);
  if (!dagValidation.valid) {
    return {
      ok: false,
      reason: "invalid_task_graph_dag",
      message: `Cannot execute Workhorse on invalid TaskGraph: ${dagValidation.errors.join("; ")}`,
      attempts: 0,
    };
  }

  const targetStepSet = new Set(params.stepIdsToRun);
  const workingPlan = clonePlan(params.existingPlan);
  const sharedContext = buildSharedContextBlock(
    params.input,
    params.archetype,
    params.today
  );

  // Count how many workhorse steps in the graph own each deliverable type
  const deliverableStepCounts = new Map<Deliverable, number>();
  for (const step of params.taskGraph.steps) {
    if (step.assignedTo === "workhorse") {
      deliverableStepCounts.set(
        step.deliverable,
        (deliverableStepCounts.get(step.deliverable) ?? 0) + 1
      );
    }
  }

  const executedStepIds: string[] = [];
  const resolutions: WorkhorseResolution[] = [];
  let totalAttempts = 0;

  for (const layer of dagValidation.layers) {
    const stepsInLayer = layer.filter(
      (step) => step.assignedTo === "workhorse" && targetStepSet.has(step.id)
    );
    if (stepsInLayer.length === 0) {
      continue;
    }

    // Snapshot plan before parallel calls in this layer so all layer steps see consistent context
    const layerInputPlan = clonePlan(workingPlan);

    const layerCalls = await Promise.all(
      stepsInLayer.map(async (step) => {
        const stepViolations = getViolationsForStep(
          params.violationsForSteps,
          step.id
        );
        const prompt = buildWorkhorseStepPrompt({
          sharedContext,
          step,
          workingPlan: layerInputPlan,
          stepViolations,
        });

        const llmRes = await params.client.generateStructured({
          systemInstruction: WORKHORSE_SYSTEM_PROMPT,
          prompt,
          schema: WorkhorseResponseSchema,
          temperature: 0.4,
        });

        return { step, llmRes };
      })
    );

    for (const { llmRes } of layerCalls) {
      totalAttempts += llmRes.attempts;
      if (!llmRes.ok) {
        return {
          ok: false,
          reason: llmRes.reason,
          message: llmRes.message,
          attempts: totalAttempts,
        };
      }
    }

    for (const { step, llmRes } of layerCalls) {
      if (!llmRes.ok) {
        continue;
      }
      const matched = extractMatchingStepResult(llmRes.data.stepResults, step.id);
      if (matched) {
        const multiStepForDeliverable =
          (deliverableStepCounts.get(step.deliverable) ?? 0) > 1;
        mergeStepDeliverable({
          plan: workingPlan,
          deliverable: step.deliverable,
          stepResult: matched,
          multiStepForDeliverable,
        });
        if (matched.resolutions && matched.resolutions.length > 0) {
          resolutions.push(...matched.resolutions);
        }
      }
      executedStepIds.push(step.id);
    }
  }

  return {
    ok: true,
    plan: workingPlan,
    executedStepIds,
    resolutions,
    attempts: totalAttempts,
  };
}
