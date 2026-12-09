import type { EventInput, Plan, Violation } from "../schemas";
import { explainBudgetItem } from "./budgetExplain";
import { explainChecklistItem } from "./checklistExplain";
import { explainScheduleItem } from "./scheduleExplain";
import type {
  ExplainContext,
  ExplainPlanItemParams,
  ItemExplanation,
  SatisfiedRuleSummary,
  ViolatedRuleSummary,
} from "./types";

export type { ExplainPlanItemParams, ItemExplanation, SatisfiedRuleSummary, ViolatedRuleSummary };

function resolveExplainParams(
  args: [ExplainPlanItemParams] | [string, EventInput, Plan, Violation[], string]
): ExplainPlanItemParams {
  if (args.length === 1) {
    return args[0];
  }
  return {
    itemId: args[0],
    input: args[1],
    plan: args[2],
    violations: args[3],
    today: args[4],
  };
}

function findScheduleExplanation(
  itemId: string,
  ctx: ExplainContext,
  violatedRules: ViolatedRuleSummary[]
): ItemExplanation | null {
  const s = ctx.plan.schedule.find((item) => item.id === itemId);
  if (s !== undefined) {
    return {
      itemId,
      itemType: "schedule",
      title: s.title,
      violatedRules,
      satisfiedRules: explainScheduleItem(s, ctx),
    };
  }
  const b = ctx.plan.budget.find((item) => item.id === itemId);
  if (b !== undefined) {
    return {
      itemId,
      itemType: "budget",
      title: b.category,
      violatedRules,
      satisfiedRules: explainBudgetItem(b, ctx),
    };
  }
  return null;
}

function buildItemExplanation(
  itemId: string,
  ctx: ExplainContext,
  violatedRules: ViolatedRuleSummary[]
): ItemExplanation | null {
  const match = findScheduleExplanation(itemId, ctx, violatedRules);
  if (match !== null) {
    return match;
  }
  const c = ctx.plan.checklist.find((item) => item.id === itemId);
  if (c === undefined) {
    return null;
  }
  return {
    itemId,
    itemType: "checklist",
    title: c.task,
    violatedRules,
    satisfiedRules: explainChecklistItem(c, ctx),
  };
}

/**
 * Produces item-level rule provenance (violated rules + concrete computed satisfied rules)
 * for any schedule, budget, or checklist item in a Plan.
 */
export function explainPlanItem(
  ...args: [ExplainPlanItemParams] | [string, EventInput, Plan, Violation[], string]
): ItemExplanation {
  const { itemId, input, plan, violations, today } = resolveExplainParams(args);
  const itemViolations = violations.filter((v) => v.itemIds.includes(itemId));
  const violatedRules: ViolatedRuleSummary[] = itemViolations.map((v) => ({
    rule: v.rule,
    severity: v.severity,
    message: v.message,
    suggestedFix: v.suggestedFix,
    source: v.source,
  }));
  const ctx: ExplainContext = {
    input,
    plan,
    today,
    itemViolatedRules: new Set(itemViolations.map((v) => v.rule)),
    planViolatedRules: new Set(violations.map((v) => v.rule)),
  };

  const result = buildItemExplanation(itemId, ctx, violatedRules);
  if (result === null) {
    throw new Error(`Plan item "${itemId}" not found in schedule, budget, or checklist.`);
  }
  return result;
}
