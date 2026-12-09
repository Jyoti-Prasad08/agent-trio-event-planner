import type {
  Deliverable,
  Plan,
  TaskGraph,
  TaskStep,
  Violation,
  WorkhorseStepResult,
} from "../core/schemas";

export type WorkhorseViolationsInput =
  ReadonlyMap<string, Violation[]> | Readonly<Record<string, Violation[]>> | Violation[];

export function clonePlan(plan?: Plan): Plan {
  if (!plan) {
    return { schedule: [], budget: [], checklist: [] };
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

export function getViolationsForStep(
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
    const typedMap = violationsForSteps as ReadonlyMap<string, Violation[]>;
    return typedMap.get(stepId) ?? [];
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

function buildReworkInstructions(step: TaskStep, stepViolations: Violation[]): string[] {
  if (stepViolations.length === 0) {
    return [
      "",
      `Produce ONLY the "${step.deliverable}" deliverable array for step "${step.id}" inside stepResults (with stepId: "${step.id}"). Omit unrelated deliverable arrays.`,
    ];
  }
  const violSummary = stepViolations.map((v) => ({
    violationId: v.id,
    severity: v.severity,
    rule: v.rule,
    itemIds: v.itemIds,
    message: v.message,
    suggestedFix: v.suggestedFix,
  }));
  return [
    "",
    "REWORK MODE — VIOLATIONS TO RESOLVE FOR THIS STEP:",
    JSON.stringify(violSummary, null, 2),
    "",
    `Return the complete updated "${step.deliverable}" array for step "${step.id}", keeping unchanged item IDs intact and fixing every violation listed above.`,
    'Include "resolutions" mapping each violationId to a one-sentence description of the change.',
  ];
}

function formatAssignedStepJson(step: TaskStep): string {
  return JSON.stringify(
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
  );
}

export function buildWorkhorseStepPrompt(params: {
  sharedContext: string;
  step: TaskStep;
  workingPlan: Plan;
  stepViolations: Violation[];
}): string {
  const { sharedContext, step, workingPlan, stepViolations } = params;
  const lines: string[] = [sharedContext, "", "ASSIGNED STEP:", formatAssignedStepJson(step)];
  const hasContext =
    workingPlan.budget.length > 0 ||
    workingPlan.schedule.length > 0 ||
    workingPlan.checklist.length > 0;
  if (hasContext) {
    lines.push(
      "",
      "CURRENT PLAN CONTEXT (preserve existing item IDs):",
      JSON.stringify(workingPlan, null, 2)
    );
  }
  lines.push(...buildReworkInstructions(step, stepViolations));
  return lines.join("\n");
}

export function countDeliverableSteps(taskGraph: TaskGraph): Map<Deliverable, number> {
  const counts = new Map<Deliverable, number>();
  for (const step of taskGraph.steps) {
    if (step.assignedTo === "workhorse") {
      counts.set(step.deliverable, (counts.get(step.deliverable) ?? 0) + 1);
    }
  }
  return counts;
}

function applyMergeList<T extends { id: string }>(params: {
  existing: T[];
  incoming: T[] | undefined;
  multi: boolean;
  cloneItem: (item: T) => T;
}): T[] {
  const { existing, incoming, multi, cloneItem } = params;
  if (!incoming || incoming.length === 0) {
    return existing;
  }
  return multi ? upsertById(existing, incoming) : incoming.map(cloneItem);
}

export function mergeStepDeliverable(params: {
  plan: Plan;
  deliverable: Deliverable;
  stepResult: WorkhorseStepResult;
  multiStepForDeliverable: boolean;
}): void {
  const { plan, deliverable, stepResult, multiStepForDeliverable: multi } = params;
  if (deliverable === "schedule") {
    plan.schedule = applyMergeList({
      existing: plan.schedule,
      incoming: stepResult.schedule,
      multi,
      cloneItem: (item) => ({ ...item }),
    });
  } else if (deliverable === "budget") {
    plan.budget = applyMergeList({
      existing: plan.budget,
      incoming: stepResult.budget,
      multi,
      cloneItem: (item) => ({ ...item }),
    });
  } else if (deliverable === "checklist") {
    plan.checklist = applyMergeList({
      existing: plan.checklist,
      incoming: stepResult.checklist,
      multi,
      cloneItem: (item) => ({ ...item, dependsOn: [...item.dependsOn] }),
    });
  }
}
