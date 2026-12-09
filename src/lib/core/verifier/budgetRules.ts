import {
  ARCHETYPE_PER_GUEST_MIN_INR,
  CONTINGENCY_MIN_PCT,
  CONTINGENCY_REGEX,
  CONTINGENCY_TARGET_PCT,
  CONTINGENCY_TARGET_RATIO,
  LOW_COST_MITIGATION_REGEX,
  ULTRA_TIGHT_PER_GUEST_INR,
  VERIFIER_RULES,
} from "../rulesCatalog";
import { type VerifierContext, resolveTargetStepId } from "./types";

function checkNegativeOrNonInteger(ctx: VerifierContext, stepId: string): void {
  const invalid = ctx.plan.budget.filter(
    (item) => !Number.isInteger(item.allocated) || item.allocated < 0
  );
  if (invalid.length === 0) {
    return;
  }
  ctx.push({
    severity: "blocking",
    rule: VERIFIER_RULES.BUDGET_NEGATIVE,
    category: "budget",
    targetStepId: stepId,
    itemIds: invalid.map((item) => item.id),
    message: `Budget contains ${String(invalid.length)} line item(s) with negative or non-integer INR amounts.`,
    suggestedFix: "Ensure every budget line item has a non-negative integer INR allocation.",
  });
}

function checkTotalOverCap(ctx: VerifierContext, stepId: string): void {
  const totalAllocated = ctx.plan.budget.reduce(
    (sum, item) => sum + (Number.isFinite(item.allocated) ? item.allocated : 0),
    0
  );
  if (totalAllocated <= ctx.input.budget) {
    return;
  }
  ctx.push({
    severity: "blocking",
    rule: VERIFIER_RULES.BUDGET_OVER_CAP,
    category: "budget",
    targetStepId: stepId,
    itemIds: ctx.plan.budget.map((item) => item.id),
    message: `Total allocated budget (INR ${String(totalAllocated)}) exceeds cap (INR ${String(ctx.input.budget)}) by INR ${String(totalAllocated - ctx.input.budget)}.`,
    suggestedFix: `Rebalance line items so the total equals or is under INR ${String(ctx.input.budget)}.`,
  });
}

function evaluateContingencyPct(params: {
  ctx: VerifierContext;
  stepId: string;
  itemIds: string[];
  contingencyTotal: number;
  targetAmount: number;
}): void {
  const { ctx, stepId, itemIds, contingencyTotal, targetAmount } = params;
  const pct =
    ctx.input.budget > 0 ? ((contingencyTotal / ctx.input.budget) * 100).toFixed(2) : "0.00";
  const belowMin = contingencyTotal * 100 < ctx.input.budget * CONTINGENCY_MIN_PCT;
  if (!belowMin && contingencyTotal * 100 >= ctx.input.budget * CONTINGENCY_TARGET_PCT) {
    return;
  }
  const detail = belowMin
    ? `below the mandatory ${String(CONTINGENCY_MIN_PCT)}% minimum.`
    : `between ${String(CONTINGENCY_MIN_PCT)}% and the recommended ${String(CONTINGENCY_TARGET_PCT)}% target.`;
  const action = belowMin
    ? `Increase contingency reserve to at least ${String(CONTINGENCY_TARGET_PCT)}% (INR ${String(targetAmount)}).`
    : `Raise contingency reserve to at least ${String(CONTINGENCY_TARGET_PCT)}% (INR ${String(targetAmount)}) if possible.`;
  ctx.push({
    severity: belowMin ? "blocking" : "warning",
    rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
    category: "budget",
    targetStepId: stepId,
    itemIds,
    message: `Contingency reserve is ${pct}% (INR ${String(contingencyTotal)}), ${detail}`,
    suggestedFix: action,
  });
}

function checkContingencyReserve(ctx: VerifierContext, stepId: string): void {
  const items = ctx.plan.budget.filter(
    (i) => CONTINGENCY_REGEX.test(i.category) || CONTINGENCY_REGEX.test(i.id)
  );
  const targetAmount = Math.ceil(ctx.input.budget * CONTINGENCY_TARGET_RATIO - 1e-9);
  if (items.length === 0) {
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
      category: "budget",
      targetStepId: stepId,
      itemIds: [],
      message: "Missing dedicated contingency reserve line item in budget.",
      suggestedFix: `Add a contingency reserve line item with at least ${String(CONTINGENCY_TARGET_PCT)}% of budget (INR ${String(targetAmount)}).`,
    });
    return;
  }
  const contingencyTotal = items.reduce(
    (s, i) => s + (Number.isFinite(i.allocated) ? Math.max(0, i.allocated) : 0),
    0
  );
  evaluateContingencyPct({
    ctx,
    stepId,
    itemIds: items.map((i) => i.id),
    contingencyTotal,
    targetAmount,
  });
}

function buildBlockingPerGuestDraft(ctx: VerifierContext, perGuestCap: number) {
  return {
    severity: "blocking" as const,
    rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
    category: "checklist",
    targetStepId: resolveTargetStepId(ctx.taskGraph, "checklist"),
    itemIds: ctx.plan.checklist.map((item) => item.id),
    message: `Per-guest budget is INR ${perGuestCap.toFixed(2)}/guest (below INR ${String(ULTRA_TIGHT_PER_GUEST_INR)}/guest) with no zero-cost, in-kind, sponsor, or BYO mitigation in the checklist.`,
    suggestedFix:
      "Add explicit zero-cost venue, sponsor, in-kind donation, or BYO refreshment mitigation tasks to the checklist instead of assuming commercial catering.",
  };
}

function checkPerGuestFloor(ctx: VerifierContext, budgetStepId: string): void {
  if (ctx.plan.checklist.some((i) => LOW_COST_MITIGATION_REGEX.test(`${i.task} ${i.note}`))) {
    return;
  }
  const perGuestCap = ctx.input.budget / ctx.input.guestCount;
  const floor = ARCHETYPE_PER_GUEST_MIN_INR[ctx.archetype];
  if (perGuestCap >= floor) return;
  if (perGuestCap < ULTRA_TIGHT_PER_GUEST_INR) {
    ctx.push(buildBlockingPerGuestDraft(ctx, perGuestCap));
    return;
  }
  ctx.push({
    severity: "warning",
    rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
    category: "budget",
    targetStepId: budgetStepId,
    itemIds: ctx.plan.budget.map((item) => item.id),
    message: `Per-guest budget (INR ${perGuestCap.toFixed(2)}/guest) is below typical ${ctx.archetype} floor (INR ${String(floor)}/guest).`,
    suggestedFix: `Consider documenting sponsor, in-kind, or cost-sharing mitigations in the checklist for this ${ctx.archetype} budget.`,
  });
}

/**
 * Verifies all deterministic budget invariants (non-negative integers, cap,
 * contingency reserve, and per-guest realism).
 */
export function verifyBudgetRules(ctx: VerifierContext): void {
  const stepId = resolveTargetStepId(ctx.taskGraph, "budget");
  checkNegativeOrNonInteger(ctx, stepId);
  checkTotalOverCap(ctx, stepId);
  checkContingencyReserve(ctx, stepId);
  checkPerGuestFloor(ctx, stepId);
}
