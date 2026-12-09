import { validateChecklistDag } from "./checklistDag";
import type { TaskGraph, TaskStep } from "./schemas";

export { validateChecklistDag };

export interface TaskGraphValidationResult {
  valid: boolean;
  errors: string[];
  layers: TaskStep[][];
}

function collectUniqueSteps(graph: TaskGraph, errors: string[]): TaskStep[] {
  const stepById = new Map<string, TaskStep>();
  const duplicateIds = new Set<string>();
  for (const step of graph.steps) {
    if (step.id.trim().length === 0) {
      errors.push("TaskStep id must be non-empty.");
    } else if (stepById.has(step.id)) {
      duplicateIds.add(step.id);
    } else {
      stepById.set(step.id, step);
    }
  }
  for (const dupId of duplicateIds) {
    errors.push(`Duplicate step id detected: "${dupId}".`);
  }
  return Array.from(stepById.values());
}

function registerStepDeps(
  step: TaskStep,
  stepById: ReadonlyMap<string, TaskStep>,
  graph: {
    errors: string[];
    inDegree: Map<string, number>;
    dependents: Map<string, string[]>;
  }
): void {
  const seenDeps = new Set<string>();
  for (const depId of step.dependsOn) {
    if (seenDeps.has(depId)) {
      continue;
    }
    seenDeps.add(depId);
    if (!stepById.has(depId)) {
      graph.errors.push(`Step "${step.id}" has dangling dependsOn reference "${depId}".`);
      continue;
    }
    graph.dependents.get(depId)?.push(step.id);
    graph.inDegree.set(step.id, (graph.inDegree.get(step.id) ?? 0) + 1);
  }
}

function unlockZeroDegreeChildren(
  dependentsList: readonly string[],
  inDegree: Map<string, number>,
  nextReadyIds: Set<string>
): void {
  for (const childId of dependentsList) {
    const deg = (inDegree.get(childId) ?? 0) - 1;
    inDegree.set(childId, deg);
    if (deg === 0) {
      nextReadyIds.add(childId);
    }
  }
}

function topoSortTaskLayers(
  uniqueSteps: TaskStep[],
  inDegree: Map<string, number>,
  dependents: ReadonlyMap<string, string[]>
): { layers: TaskStep[][]; visited: Set<string> } {
  const layers: TaskStep[][] = [];
  const visited = new Set<string>();
  let current = uniqueSteps.filter((s) => (inDegree.get(s.id) ?? 0) === 0);

  while (current.length > 0) {
    layers.push(current);
    const nextReadyIds = new Set<string>();
    for (const step of current) {
      visited.add(step.id);
      unlockZeroDegreeChildren(dependents.get(step.id) ?? [], inDegree, nextReadyIds);
    }
    current = uniqueSteps.filter((s) => nextReadyIds.has(s.id));
  }
  return { layers, visited };
}

function validateAuditAssignment(step: TaskStep, errors: string[]): void {
  if (step.assignedTo === "devils_advocate" && step.deliverable !== "audit") {
    errors.push(
      `Step "${step.id}" is assigned to devils_advocate but has deliverable "${step.deliverable}" instead of "audit".`
    );
  } else if (step.deliverable === "audit" && step.assignedTo !== "devils_advocate") {
    errors.push(
      `Step "${step.id}" has deliverable "audit" but is assigned to "${step.assignedTo}" instead of "devils_advocate".`
    );
  }
}

function validateDeliverablesAndAudit(graph: TaskGraph, errors: string[]): void {
  for (const deliverable of ["budget", "schedule", "checklist"] as const) {
    if (!graph.steps.some((s) => s.deliverable === deliverable)) {
      errors.push(`TaskGraph must include at least one step with deliverable "${deliverable}".`);
    }
  }
  const auditSteps = graph.steps.filter(
    (s) => s.assignedTo === "devils_advocate" && s.deliverable === "audit"
  );
  if (auditSteps.length !== 1) {
    errors.push(
      `TaskGraph must include exactly one devils_advocate audit step, found ${String(auditSteps.length)}.`
    );
  }
  for (const step of graph.steps) {
    validateAuditAssignment(step, errors);
  }
}

/**
 * Validates that a TaskGraph is a well-formed DAG with unique IDs, valid dependencies,
 * required deliverables (budget, schedule, checklist), and exactly one devils_advocate audit step.
 */
export function validateTaskGraphDag(graph: TaskGraph): TaskGraphValidationResult {
  const errors: string[] = [];
  if (graph.steps.length === 0) {
    return { valid: false, errors: ["TaskGraph must contain at least one step."], layers: [] };
  }
  const uniqueSteps = collectUniqueSteps(graph, errors);
  const stepById = new Map(uniqueSteps.map((s) => [s.id, s]));
  const inDegree = new Map(uniqueSteps.map((s) => [s.id, 0]));
  const dependents = new Map(uniqueSteps.map((s) => [s.id, [] as string[]]));
  for (const step of uniqueSteps) {
    registerStepDeps(step, stepById, { errors, inDegree, dependents });
  }
  const { layers, visited } = topoSortTaskLayers(uniqueSteps, inDegree, dependents);
  if (visited.size < uniqueSteps.length) {
    const cyclic = uniqueSteps.filter((s) => !visited.has(s.id)).map((s) => s.id);
    errors.push(`Cycle detected in TaskGraph involving steps: ${cyclic.join(", ")}.`);
  }
  validateDeliverablesAndAudit(graph, errors);
  const valid = errors.length === 0;
  return { valid, errors, layers: valid ? layers : [] };
}
