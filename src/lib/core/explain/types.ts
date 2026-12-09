import type { EventInput, Plan, Severity, Violation, ViolationSource } from "../schemas";

type ItemType = "schedule" | "budget" | "checklist";

export interface ViolatedRuleSummary {
  rule: string;
  severity: Severity;
  message: string;
  suggestedFix: string;
  source: ViolationSource;
}

export interface SatisfiedRuleSummary {
  rule: string;
  reason: string;
}

export interface ItemExplanation {
  itemId: string;
  itemType: ItemType;
  title: string;
  violatedRules: ViolatedRuleSummary[];
  satisfiedRules: SatisfiedRuleSummary[];
}

export interface ExplainContext {
  input: EventInput;
  plan: Plan;
  today: string;
  itemViolatedRules: ReadonlySet<string>;
  planViolatedRules: ReadonlySet<string>;
}

export interface ExplainPlanItemParams {
  itemId: string;
  input: EventInput;
  plan: Plan;
  violations: Violation[];
  today: string;
}
