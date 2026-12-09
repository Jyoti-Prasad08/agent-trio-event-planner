import type { ChecklistItem, TaskGraph, TaskStep } from "./schemas";

export interface TaskGraphValidationResult {
  valid: boolean;
  errors: string[];
  layers: TaskStep[][];
}

export interface ChecklistMissingRefError {
  itemId: string;
  missingId: string;
}

export interface ChecklistDagValidationResult {
  valid: boolean;
  cycleItemIds: string[];
  missingRefErrors: ChecklistMissingRefError[];
}

/**
 * Validates that a TaskGraph is a well-formed DAG with unique IDs, valid dependencies,
 * required deliverables (budget, schedule, checklist), and exactly one devils_advocate audit step.
 * Returns topological execution layers suitable for concurrent Promise.all execution per layer.
 */
export function validateTaskGraphDag(graph: TaskGraph): TaskGraphValidationResult {
  const errors: string[] = [];

  if (graph.steps.length === 0) {
    return {
      valid: false,
      errors: ["TaskGraph must contain at least one step."],
      layers: [],
    };
  }

  const stepById = new Map<string, TaskStep>();
  const duplicateIds = new Set<string>();

  for (const step of graph.steps) {
    if (step.id.trim().length === 0) {
      errors.push("TaskStep id must be non-empty.");
      continue;
    }
    if (stepById.has(step.id)) {
      duplicateIds.add(step.id);
    } else {
      stepById.set(step.id, step);
    }
  }

  for (const dupId of duplicateIds) {
    errors.push(`Duplicate step id detected: "${dupId}".`);
  }

  const uniqueSteps = Array.from(stepById.values());
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const step of uniqueSteps) {
    inDegree.set(step.id, 0);
    dependents.set(step.id, []);
  }

  for (const step of uniqueSteps) {
    const seenDeps = new Set<string>();
    for (const depId of step.dependsOn) {
      if (seenDeps.has(depId)) {
        continue;
      }
      seenDeps.add(depId);

      if (!stepById.has(depId)) {
        errors.push(`Step "${step.id}" has dangling dependsOn reference "${depId}".`);
        continue;
      }

      const list = dependents.get(depId);
      if (list !== undefined) {
        list.push(step.id);
      }
      inDegree.set(step.id, (inDegree.get(step.id) ?? 0) + 1);
    }
  }

  // Kahn's layered topological sort preserving input order within each layer
  const layers: TaskStep[][] = [];
  const visited = new Set<string>();
  let currentLayer = uniqueSteps.filter((step) => (inDegree.get(step.id) ?? 0) === 0);

  while (currentLayer.length > 0) {
    layers.push(currentLayer);
    const nextReadyIds = new Set<string>();

    for (const step of currentLayer) {
      visited.add(step.id);
      const children = dependents.get(step.id) ?? [];
      for (const childId of children) {
        const nextDegree = (inDegree.get(childId) ?? 0) - 1;
        inDegree.set(childId, nextDegree);
        if (nextDegree === 0) {
          nextReadyIds.add(childId);
        }
      }
    }

    currentLayer = uniqueSteps.filter((step) => nextReadyIds.has(step.id));
  }

  if (visited.size < uniqueSteps.length) {
    const cyclicIds = uniqueSteps
      .filter((step) => !visited.has(step.id))
      .map((step) => step.id);
    errors.push(`Cycle detected in TaskGraph involving steps: ${cyclicIds.join(", ")}.`);
  }

  // Required deliverables and Devil's Advocate audit step checks
  const budgetCount = graph.steps.filter((s) => s.deliverable === "budget").length;
  const scheduleCount = graph.steps.filter((s) => s.deliverable === "schedule").length;
  const checklistCount = graph.steps.filter((s) => s.deliverable === "checklist").length;
  const auditSteps = graph.steps.filter(
    (s) => s.assignedTo === "devils_advocate" && s.deliverable === "audit"
  );

  if (budgetCount === 0) {
    errors.push('TaskGraph must include at least one step with deliverable "budget".');
  }
  if (scheduleCount === 0) {
    errors.push('TaskGraph must include at least one step with deliverable "schedule".');
  }
  if (checklistCount === 0) {
    errors.push('TaskGraph must include at least one step with deliverable "checklist".');
  }
  if (auditSteps.length !== 1) {
    errors.push(
      `TaskGraph must include exactly one devils_advocate audit step, found ${auditSteps.length}.`
    );
  }

  for (const step of graph.steps) {
    if (step.assignedTo === "devils_advocate" && step.deliverable !== "audit") {
      errors.push(
        `Step "${step.id}" is assigned to devils_advocate but has deliverable "${step.deliverable}" instead of "audit".`
      );
    }
    if (step.deliverable === "audit" && step.assignedTo !== "devils_advocate") {
      errors.push(
        `Step "${step.id}" has deliverable "audit" but is assigned to "${step.assignedTo}" instead of "devils_advocate".`
      );
    }
  }

  const valid = errors.length === 0;
  return {
    valid,
    errors,
    layers: valid ? layers : [],
  };
}

/**
 * Validates that checklist item dependencies reference existing items and form a DAG
 * using Kahn's topological sort algorithm.
 */
export function validateChecklistDag(items: ChecklistItem[]): ChecklistDagValidationResult {
  const missingRefErrors: ChecklistMissingRefError[] = [];
  const knownIds = new Set<string>(items.map((item) => item.id));
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const item of items) {
    if (!inDegree.has(item.id)) {
      inDegree.set(item.id, 0);
      dependents.set(item.id, []);
    }
  }

  for (const item of items) {
    const seenDeps = new Set<string>();
    for (const depId of item.dependsOn) {
      if (seenDeps.has(depId)) {
        continue;
      }
      seenDeps.add(depId);

      if (!knownIds.has(depId)) {
        missingRefErrors.push({ itemId: item.id, missingId: depId });
        continue;
      }

      const list = dependents.get(depId);
      if (list !== undefined) {
        list.push(item.id);
      }
      inDegree.set(item.id, (inDegree.get(item.id) ?? 0) + 1);
    }
  }

  // Kahn's algorithm on unique item IDs
  const queue: string[] = [];
  for (const [id, degree] of inDegree.entries()) {
    if (degree === 0) {
      queue.push(id);
    }
  }

  const visited = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const currentId = queue[head];
    head += 1;
    if (currentId === undefined) {
      continue;
    }
    visited.add(currentId);

    const children = dependents.get(currentId) ?? [];
    for (const childId of children) {
      const nextDegree = (inDegree.get(childId) ?? 0) - 1;
      inDegree.set(childId, nextDegree);
      if (nextDegree === 0) {
        queue.push(childId);
      }
    }
  }

  const cycleItemIds: string[] = [];
  const recordedCycles = new Set<string>();
  for (const item of items) {
    if (!visited.has(item.id) && !recordedCycles.has(item.id)) {
      recordedCycles.add(item.id);
      cycleItemIds.push(item.id);
    }
  }

  return {
    valid: cycleItemIds.length === 0 && missingRefErrors.length === 0,
    cycleItemIds,
    missingRefErrors,
  };
}
