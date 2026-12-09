import type { VerifierRuleId } from "../rulesCatalog";
import type {
  Archetype,
  Deliverable,
  EventInput,
  Plan,
  Severity,
  TaskGraph,
  Violation,
} from "../schemas";

interface ViolationDraft {
  severity: Severity;
  rule: VerifierRuleId;
  category: string;
  targetStepId: string;
  itemIds: string[];
  message: string;
  suggestedFix: string;
}

export type PushViolationFn = (draft: ViolationDraft) => void;

export interface VerifierContext {
  input: EventInput;
  plan: Plan;
  taskGraph: TaskGraph;
  archetype: Archetype;
  today: string;
  push: PushViolationFn;
}

export function resolveTargetStepId(taskGraph: TaskGraph, deliverable: Deliverable): string {
  const step = taskGraph.steps.find((s) => s.deliverable === deliverable);
  return step?.id ?? `step-${deliverable}`;
}

export function createViolationCollector(): {
  violations: Violation[];
  push: PushViolationFn;
} {
  const violations: Violation[] = [];
  let seq = 0;

  const push: PushViolationFn = (draft: ViolationDraft): void => {
    seq += 1;
    violations.push({
      id: `viol-${draft.rule.toLowerCase()}-${String(seq)}`,
      severity: draft.severity,
      rule: draft.rule,
      category: draft.category,
      targetStepId: draft.targetStepId,
      itemIds: draft.itemIds,
      message: draft.message,
      suggestedFix: draft.suggestedFix,
      source: "verifier",
    });
  };

  return { violations, push };
}
