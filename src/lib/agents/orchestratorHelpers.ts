import type {
  Deliverable,
  PlanResult,
  RoundTrace,
  TaskGraph,
  TaskStep,
  Violation,
} from "../core/schemas";
import { runTrackAFallback } from "./fallbackRunner";

export { runTrackAFallback };

export type PlanStreamStage =
  "mastermind" | "workhorse" | "devils_advocate" | "rework" | "fallback";

export type PlanStreamEvent =
  | { type: "stage"; stage: PlanStreamStage; message: string; round?: number; timestamp: string }
  | { type: "round"; trace: RoundTrace; timestamp: string }
  | {
      type: "violation";
      round: number;
      blockingCount: number;
      warningCount: number;
      firewallDroppedCount: number;
      violations: Violation[];
      timestamp: string;
    }
  | { type: "final"; result: PlanResult; cacheHit?: boolean; timestamp: string }
  | { type: "error"; error: string; code?: string; timestamp: string };

export function nowIso(): string {
  return new Date().toISOString();
}

export function emitEvent(
  onEvent: ((event: PlanStreamEvent) => void) | undefined,
  event: PlanStreamEvent
): void {
  onEvent?.(event);
}

function resolveWorkhorseStepId(
  violation: Violation,
  workhorseSteps: TaskStep[],
  workhorseById: ReadonlyMap<string, TaskStep>
): string | undefined {
  if (workhorseById.has(violation.targetStepId)) {
    return violation.targetStepId;
  }
  let preferred: Deliverable = "checklist";
  if (violation.category === "budget") {
    preferred = "budget";
  } else if (violation.category === "schedule") {
    preferred = "schedule";
  }
  return workhorseSteps.find((s) => s.deliverable === preferred)?.id ?? workhorseSteps[0]?.id;
}

export function groupBlockingViolationsByStep(
  blockingViolations: Violation[],
  taskGraph: TaskGraph
): { orderedStepIds: string[]; grouped: Map<string, Violation[]> } {
  const workhorseSteps = taskGraph.steps.filter((s) => s.assignedTo === "workhorse");
  const workhorseById = new Map<string, TaskStep>(workhorseSteps.map((s) => [s.id, s]));
  const grouped = new Map<string, Violation[]>();
  const orderedStepIds: string[] = [];

  for (const violation of blockingViolations) {
    const resolved = resolveWorkhorseStepId(violation, workhorseSteps, workhorseById);
    if (!resolved) continue;
    const existing = grouped.get(resolved);
    if (existing) {
      existing.push(violation);
    } else {
      grouped.set(resolved, [violation]);
      orderedStepIds.push(resolved);
    }
  }
  return { orderedStepIds, grouped };
}
