import { classifyArchetype } from "../dates";
import {
  ARCHETYPE_PER_GUEST_MIN_INR,
  CONTINGENCY_REGEX,
  CONTINGENCY_TARGET_PCT,
  LOW_COST_MITIGATION_REGEX,
  VERIFIER_RULES,
} from "../rulesCatalog";
import type { BudgetItem } from "../schemas";
import type { ExplainContext, SatisfiedRuleSummary } from "./types";

function groupIndianDigits(rest: string): string {
  let grouped = "";
  let count = 0;
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (count > 0 && count % 2 === 0) {
      grouped = `,${grouped}`;
    }
    grouped = `${rest.charAt(i)}${grouped}`;
    count += 1;
  }
  return grouped;
}

function formatInrPlain(amount: number): string {
  const isNegative = amount < 0;
  const digits = String(Math.trunc(Math.abs(amount)));
  if (digits.length <= 3) {
    return isNegative ? `-${digits}` : digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  return `${isNegative ? "-" : ""}${groupIndianDigits(rest)},${lastThree}`;
}

function computeBudgetStats(ctx: ExplainContext): {
  totalAllocated: number;
  contingencyTotal: number;
  contingencyPct: string;
  hasHealthyContingency: boolean;
} {
  const totalAllocated = ctx.plan.budget.reduce(
    (sum, b) => sum + (Number.isFinite(b.allocated) ? b.allocated : 0),
    0
  );
  const contingencyItems = ctx.plan.budget.filter(
    (b) => CONTINGENCY_REGEX.test(b.category) || CONTINGENCY_REGEX.test(b.id)
  );
  const contingencyTotal = contingencyItems.reduce(
    (sum, b) => sum + (Number.isFinite(b.allocated) ? Math.max(0, b.allocated) : 0),
    0
  );
  const contingencyPct =
    ctx.input.budget > 0 ? ((contingencyTotal / ctx.input.budget) * 100).toFixed(1) : "0.0";
  const hasHealthyContingency =
    contingencyItems.length > 0 &&
    contingencyTotal * 100 >= ctx.input.budget * CONTINGENCY_TARGET_PCT;
  return { totalAllocated, contingencyTotal, contingencyPct, hasHealthyContingency };
}

function addPerGuestSatisfied(ctx: ExplainContext, satisfied: SatisfiedRuleSummary[]): void {
  if (
    ctx.itemViolatedRules.has(VERIFIER_RULES.BUDGET_PER_GUEST_MIN) ||
    ctx.planViolatedRules.has(VERIFIER_RULES.BUDGET_PER_GUEST_MIN)
  ) {
    return;
  }
  const perGuest = ctx.input.budget / ctx.input.guestCount;
  const archetype = classifyArchetype(ctx.input.eventType);
  const archetypeFloor = ARCHETYPE_PER_GUEST_MIN_INR[archetype];
  const hasMitigation = ctx.plan.checklist.some((chk) =>
    LOW_COST_MITIGATION_REGEX.test(`${chk.task} ${chk.note}`)
  );

  if (perGuest >= archetypeFloor) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
      reason: `Per-guest budget ₹${perGuest.toFixed(2)}/guest meets ${archetype} floor (₹${formatInrPlain(archetypeFloor)}/guest)`,
    });
  } else if (hasMitigation) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
      reason: `Per-guest budget ₹${perGuest.toFixed(2)}/guest is supported by zero-cost/in-kind/sponsor/BYO checklist mitigation`,
    });
  }
}

function addCapSatisfied(params: {
  ctx: ExplainContext;
  stats: ReturnType<typeof computeBudgetStats>;
  satisfied: SatisfiedRuleSummary[];
}): void {
  const { ctx, stats, satisfied } = params;
  const noCapViolation =
    !ctx.itemViolatedRules.has(VERIFIER_RULES.BUDGET_OVER_CAP) &&
    !ctx.planViolatedRules.has(VERIFIER_RULES.BUDGET_OVER_CAP);
  if (!noCapViolation || stats.totalAllocated > ctx.input.budget) {
    return;
  }
  const reserveDetail = stats.hasHealthyContingency
    ? ` (${stats.contingencyPct}% contingency reserve >= ${String(CONTINGENCY_TARGET_PCT)}% target)`
    : "";
  satisfied.push({
    rule: VERIFIER_RULES.BUDGET_OVER_CAP,
    reason: `Within ₹${formatInrPlain(ctx.input.budget)} cap (total allocated ₹${formatInrPlain(stats.totalAllocated)})${reserveDetail}`,
  });
}

function addCapAndContingencySatisfied(params: {
  item: BudgetItem;
  ctx: ExplainContext;
  stats: ReturnType<typeof computeBudgetStats>;
  satisfied: SatisfiedRuleSummary[];
}): void {
  const { item, ctx, stats, satisfied } = params;
  addCapSatisfied({ ctx, stats, satisfied });
  const isContingency = CONTINGENCY_REGEX.test(item.category) || CONTINGENCY_REGEX.test(item.id);
  const contingencyHealthy =
    isContingency &&
    stats.hasHealthyContingency &&
    !ctx.itemViolatedRules.has(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW) &&
    !ctx.planViolatedRules.has(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);
  if (contingencyHealthy) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
      reason: `Contingency reserve ₹${formatInrPlain(stats.contingencyTotal)} is ${stats.contingencyPct}% of ₹${formatInrPlain(ctx.input.budget)} cap (>= ${String(CONTINGENCY_TARGET_PCT)}% target)`,
    });
  }
}

/**
 * Computes satisfied verifier rules for a single budget line item.
 */
export function explainBudgetItem(item: BudgetItem, ctx: ExplainContext): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];
  const stats = computeBudgetStats(ctx);

  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.BUDGET_NEGATIVE) &&
    Number.isInteger(item.allocated) &&
    item.allocated >= 0
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_NEGATIVE,
      reason: `Non-negative integer allocation of ₹${formatInrPlain(item.allocated)}`,
    });
  }

  addCapAndContingencySatisfied({ item, ctx, stats, satisfied });
  addPerGuestSatisfied(ctx, satisfied);
  return satisfied;
}
