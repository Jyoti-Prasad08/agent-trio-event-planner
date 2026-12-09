import type { BudgetItem } from "./schemas";

export interface AllocationWeight {
  id: string;
  weight: number;
  minAmount?: number;
}

const CONTINGENCY_PATTERN = /contingency|reserve|buffer/i;

function hamiltonDistribute(
  total: number,
  entries: ReadonlyArray<{ id: string; weight: number }>
): Map<string, number> {
  const result = new Map<string, number>();
  if (entries.length === 0) {
    return result;
  }

  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);

  if (totalWeight <= 0) {
    const base = Math.floor(total / entries.length);
    let remainder = total - base * entries.length;
    for (const entry of entries) {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) {
        remainder -= 1;
      }
      result.set(entry.id, base + extra);
    }
    return result;
  }

  interface Share {
    id: string;
    index: number;
    weight: number;
    floorVal: number;
    remainder: number;
  }

  const shares: Share[] = entries.map((entry, index) => {
    const exact = (total * entry.weight) / totalWeight;
    const floorVal = Math.floor(exact);
    return {
      id: entry.id,
      index,
      weight: entry.weight,
      floorVal,
      remainder: exact - floorVal,
    };
  });

  let allocatedSum = shares.reduce((sum, share) => sum + share.floorVal, 0);
  const delta = total - allocatedSum;

  if (delta > 0) {
    const byRemainderDesc = [...shares].sort((a, b) => {
      const remDiff = b.remainder - a.remainder;
      if (Math.abs(remDiff) > 1e-12) {
        return remDiff;
      }
      if (b.weight !== a.weight) {
        return b.weight - a.weight;
      }
      return a.index - b.index;
    });

    for (let i = 0; i < delta; i += 1) {
      const target = byRemainderDesc[i % byRemainderDesc.length];
      if (target !== undefined) {
        target.floorVal += 1;
      }
    }
  } else if (delta < 0) {
    const byRemainderAsc = [...shares].sort((a, b) => {
      const remDiff = a.remainder - b.remainder;
      if (Math.abs(remDiff) > 1e-12) {
        return remDiff;
      }
      return b.index - a.index;
    });

    let toSubtract = -delta;
    for (const target of byRemainderAsc) {
      if (toSubtract === 0) {
        break;
      }
      if (target.floorVal > 0) {
        target.floorVal -= 1;
        toSubtract -= 1;
      }
    }
  }

  allocatedSum = 0;
  for (const share of shares) {
    allocatedSum += share.floorVal;
    result.set(share.id, share.floorVal);
  }

  if (allocatedSum !== total) {
    throw new Error(
      `Internal allocation invariant failed: expected ${total}, got ${allocatedSum}`
    );
  }

  return result;
}

/**
 * Allocates an exact integer rupee cap across weighted items using the Largest Remainder
 * (Hamilton) method. Guarantees all allocations are non-negative integers summing exactly to cap.
 */
export function allocateIntegerRupees(
  cap: number,
  weights: AllocationWeight[]
): Map<string, number> {
  if (!Number.isInteger(cap) || cap < 0) {
    throw new RangeError(`Budget cap must be a non-negative integer, received: ${cap}`);
  }

  if (weights.length === 0) {
    if (cap === 0) {
      return new Map<string, number>();
    }
    throw new Error("Cannot allocate a positive cap across zero weight items.");
  }

  const seenIds = new Set<string>();
  const normalized = weights.map((entry) => {
    if (entry.id.trim().length === 0) {
      throw new Error("Allocation item id must be non-empty.");
    }
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate allocation item id: "${entry.id}".`);
    }
    seenIds.add(entry.id);

    if (!Number.isFinite(entry.weight) || entry.weight < 0) {
      throw new RangeError(
        `Weight for "${entry.id}" must be a finite non-negative number, received: ${entry.weight}`
      );
    }

    const minAmount = entry.minAmount ?? 0;
    if (!Number.isInteger(minAmount) || minAmount < 0) {
      throw new RangeError(
        `minAmount for "${entry.id}" must be a non-negative integer, received: ${minAmount}`
      );
    }

    return {
      id: entry.id,
      weight: entry.weight,
      minAmount,
    };
  });

  const totalMin = normalized.reduce((sum, item) => sum + item.minAmount, 0);

  if (totalMin > cap) {
    return hamiltonDistribute(
      cap,
      normalized.map((item) => ({ id: item.id, weight: item.minAmount }))
    );
  }

  const remainingCap = cap - totalMin;
  const distributed = hamiltonDistribute(
    remainingCap,
    normalized.map((item) => ({ id: item.id, weight: item.weight }))
  );

  const finalMap = new Map<string, number>();
  for (const item of normalized) {
    finalMap.set(item.id, item.minAmount + (distributed.get(item.id) ?? 0));
  }

  return finalMap;
}

function createUniqueContingencyId(existingItems: ReadonlyArray<BudgetItem>): string {
  const existingIds = new Set(existingItems.map((item) => item.id));
  if (!existingIds.has("bud-contingency")) {
    return "bud-contingency";
  }
  let suffix = 1;
  while (existingIds.has(`bud-contingency-${suffix}`)) {
    suffix += 1;
  }
  return `bud-contingency-${suffix}`;
}

/**
 * Rebalances a list of budget items to match an exact integer cap while guaranteeing
 * zero negative allocations and at least `minContingencyPct` (default 10%) in contingency.
 * Preserves existing item IDs.
 */
export function rebalancePlanBudget(
  items: BudgetItem[],
  cap: number,
  minContingencyPct = 0.1
): BudgetItem[] {
  if (!Number.isInteger(cap) || cap < 0) {
    throw new RangeError(`Budget cap must be a non-negative integer, received: ${cap}`);
  }
  if (!Number.isFinite(minContingencyPct) || minContingencyPct < 0 || minContingencyPct > 1) {
    throw new RangeError(
      `minContingencyPct must be between 0 and 1, received: ${minContingencyPct}`
    );
  }

  if (items.length === 0) {
    if (cap === 0) {
      return [];
    }
    return [
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: cap,
        rationale: "Dedicated contingency reserve allocated for event budget.",
      },
    ];
  }

  const workingItems: BudgetItem[] = items.map((item) => ({ ...item }));
  let contingencyIndex = workingItems.findIndex(
    (item) => CONTINGENCY_PATTERN.test(item.category) || CONTINGENCY_PATTERN.test(item.id)
  );

  if (contingencyIndex === -1) {
    workingItems.push({
      id: createUniqueContingencyId(workingItems),
      category: "Contingency Reserve",
      allocated: 0,
      rationale: "Dedicated contingency reserve for unforeseen event expenses.",
    });
    contingencyIndex = workingItems.length - 1;
  }

  const contingencyItem = workingItems[contingencyIndex];
  if (contingencyItem === undefined) {
    throw new Error("Internal error locating contingency budget item.");
  }

  const targetContingency =
    cap === 0 ? 0 : Math.min(cap, Math.ceil(cap * minContingencyPct - 1e-9));

  const rawWeights = workingItems.map((item) => Math.max(0, item.allocated));
  const totalRawWeight = rawWeights.reduce((sum, w) => sum + w, 0);

  const proportionalMap = allocateIntegerRupees(
    cap,
    workingItems.map((item, idx) => ({
      id: item.id,
      weight: totalRawWeight > 0 ? (rawWeights[idx] ?? 0) : 1,
    }))
  );

  const proportionalContingency = proportionalMap.get(contingencyItem.id) ?? 0;

  if (proportionalContingency >= targetContingency || workingItems.length === 1) {
    return workingItems.map((item) => ({
      ...item,
      allocated: proportionalMap.get(item.id) ?? 0,
    }));
  }

  const remainingCap = cap - targetContingency;
  const nonContingencyItems = workingItems.filter((_, idx) => idx !== contingencyIndex);
  const nonContingencyRawWeights = nonContingencyItems.map((item) =>
    Math.max(0, item.allocated)
  );
  const totalOtherWeight = nonContingencyRawWeights.reduce((sum, w) => sum + w, 0);

  const otherMap = allocateIntegerRupees(
    remainingCap,
    nonContingencyItems.map((item, idx) => ({
      id: item.id,
      weight: totalOtherWeight > 0 ? (nonContingencyRawWeights[idx] ?? 0) : 1,
    }))
  );

  return workingItems.map((item, idx) => ({
    ...item,
    allocated:
      idx === contingencyIndex
        ? targetContingency
        : (otherMap.get(item.id) ?? 0),
  }));
}
