import { allocateIntegerRupees } from "./allocator";
import { CONTINGENCY_REGEX, CONTINGENCY_TARGET_RATIO } from "./rulesCatalog";
import type { BudgetItem } from "./schemas";

function createUniqueContingencyId(existingItems: readonly BudgetItem[]): string {
  const existingIds = new Set(existingItems.map((item) => item.id));
  if (!existingIds.has("bud-contingency")) {
    return "bud-contingency";
  }
  let suffix = 1;
  while (existingIds.has(`bud-contingency-${String(suffix)}`)) {
    suffix += 1;
  }
  return `bud-contingency-${String(suffix)}`;
}

function ensureContingencyItem(workingItems: BudgetItem[]): { index: number; item: BudgetItem } {
  let index = workingItems.findIndex(
    (item) => CONTINGENCY_REGEX.test(item.category) || CONTINGENCY_REGEX.test(item.id)
  );
  if (index === -1) {
    workingItems.push({
      id: createUniqueContingencyId(workingItems),
      category: "Contingency Reserve",
      allocated: 0,
      rationale: "Dedicated contingency reserve for unforeseen event expenses.",
    });
    index = workingItems.length - 1;
  }
  const item = workingItems[index];
  if (item === undefined) {
    throw new Error("Internal error locating contingency budget item.");
  }
  return { index, item };
}

function allocateWeightedSlice(
  totalCap: number,
  items: readonly BudgetItem[]
): Map<string, number> {
  const weights = items.map((item) => Math.max(0, item.allocated));
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  return allocateIntegerRupees(
    totalCap,
    items.map((item, idx) => ({ id: item.id, weight: totalWeight > 0 ? (weights[idx] ?? 0) : 1 }))
  );
}

function assertRebalanceArgs(cap: number, minContingencyPct: number): void {
  if (!Number.isInteger(cap) || cap < 0) {
    throw new RangeError(`Budget cap must be a non-negative integer, received: ${String(cap)}`);
  }
  if (!Number.isFinite(minContingencyPct) || minContingencyPct < 0 || minContingencyPct > 1) {
    throw new RangeError(
      `minContingencyPct must be between 0 and 1, received: ${String(minContingencyPct)}`
    );
  }
}

function applyRebalanceAllocation(
  workingItems: BudgetItem[],
  cap: number,
  minContingencyPct: number
): BudgetItem[] {
  const { index: contingencyIndex, item: contingencyItem } = ensureContingencyItem(workingItems);
  const targetContingency =
    cap === 0 ? 0 : Math.min(cap, Math.ceil(cap * minContingencyPct - 1e-9));
  const proportionalMap = allocateWeightedSlice(cap, workingItems);
  if (
    (proportionalMap.get(contingencyItem.id) ?? 0) >= targetContingency ||
    workingItems.length === 1
  ) {
    return workingItems.map((item) => ({ ...item, allocated: proportionalMap.get(item.id) ?? 0 }));
  }
  const otherMap = allocateWeightedSlice(
    cap - targetContingency,
    workingItems.filter((_, idx) => idx !== contingencyIndex)
  );
  return workingItems.map((item, idx) => ({
    ...item,
    allocated: idx === contingencyIndex ? targetContingency : (otherMap.get(item.id) ?? 0),
  }));
}

/**
 * Rebalances a list of budget items to match an exact integer cap while guaranteeing
 * zero negative allocations and at least `minContingencyPct` (default 10%) in contingency.
 */
export function rebalancePlanBudget(
  items: BudgetItem[],
  cap: number,
  minContingencyPct = CONTINGENCY_TARGET_RATIO
): BudgetItem[] {
  assertRebalanceArgs(cap, minContingencyPct);
  if (items.length === 0) {
    return cap === 0
      ? []
      : [
          {
            id: "bud-contingency",
            category: "Contingency Reserve",
            allocated: cap,
            rationale: "Dedicated contingency reserve allocated for event budget.",
          },
        ];
  }
  return applyRebalanceAllocation(
    items.map((item) => ({ ...item })),
    cap,
    minContingencyPct
  );
}
