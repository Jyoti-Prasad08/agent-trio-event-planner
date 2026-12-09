import type { ChecklistItem } from "./schemas";

interface ChecklistMissingRefError {
  itemId: string;
  missingId: string;
}

export interface ChecklistDagValidationResult {
  valid: boolean;
  cycleItemIds: string[];
  missingRefErrors: ChecklistMissingRefError[];
}

function registerChecklistDeps(
  item: ChecklistItem,
  knownIds: ReadonlySet<string>,
  graph: {
    missingRefErrors: ChecklistMissingRefError[];
    inDegree: Map<string, number>;
    dependents: Map<string, string[]>;
  }
): void {
  const seenDeps = new Set<string>();
  for (const depId of item.dependsOn) {
    if (seenDeps.has(depId)) {
      continue;
    }
    seenDeps.add(depId);
    if (!knownIds.has(depId)) {
      graph.missingRefErrors.push({ itemId: item.id, missingId: depId });
      continue;
    }
    graph.dependents.get(depId)?.push(item.id);
    graph.inDegree.set(item.id, (graph.inDegree.get(item.id) ?? 0) + 1);
  }
}

function runKahnChecklistSort(
  inDegree: Map<string, number>,
  dependents: ReadonlyMap<string, string[]>
): Set<string> {
  const queue: string[] = [];
  for (const [id, degree] of inDegree.entries()) {
    if (degree === 0) {
      queue.push(id);
    }
  }

  const visited = new Set<string>();
  for (const currentId of queue) {
    visited.add(currentId);
    for (const childId of dependents.get(currentId) ?? []) {
      const nextDegree = (inDegree.get(childId) ?? 0) - 1;
      inDegree.set(childId, nextDegree);
      if (nextDegree === 0) {
        queue.push(childId);
      }
    }
  }
  return visited;
}

function collectUnvisitedCycleIds(items: ChecklistItem[], visited: ReadonlySet<string>): string[] {
  const cycleItemIds: string[] = [];
  const recordedCycles = new Set<string>();
  for (const item of items) {
    if (!visited.has(item.id) && !recordedCycles.has(item.id)) {
      recordedCycles.add(item.id);
      cycleItemIds.push(item.id);
    }
  }
  return cycleItemIds;
}

/**
 * Validates that checklist item dependencies reference existing items and form a DAG
 * using Kahn's topological sort algorithm.
 */
export function validateChecklistDag(items: ChecklistItem[]): ChecklistDagValidationResult {
  const knownIds = new Set<string>(items.map((item) => item.id));
  const missingRefErrors: ChecklistMissingRefError[] = [];
  const inDegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();

  for (const item of items) {
    if (!inDegree.has(item.id)) {
      inDegree.set(item.id, 0);
      dependents.set(item.id, []);
    }
  }
  for (const item of items) {
    registerChecklistDeps(item, knownIds, { missingRefErrors, inDegree, dependents });
  }
  const cycleItemIds = collectUnvisitedCycleIds(items, runKahnChecklistSort(inDegree, dependents));
  return {
    valid: cycleItemIds.length === 0 && missingRefErrors.length === 0,
    cycleItemIds,
    missingRefErrors,
  };
}
