export interface AllocationWeight {
  id: string;
  weight: number;
  minAmount?: number;
}

export interface AllocationWeight {
  id: string;
  weight: number;
  minAmount?: number;
}

interface Share {
  id: string;
  index: number;
  weight: number;
  floorVal: number;
  remainder: number;
}

function distributeEqualZeroWeight(
  total: number,
  entries: readonly { id: string; weight: number }[]
): Map<string, number> {
  const result = new Map<string, number>();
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

function addPositiveRemainder(shares: Share[], delta: number): void {
  const sorted = [...shares].sort((a, b) => {
    const diff = b.remainder - a.remainder;
    if (Math.abs(diff) > 1e-12) {
      return diff;
    }
    return b.weight !== a.weight ? b.weight - a.weight : a.index - b.index;
  });
  for (let i = 0; i < delta; i += 1) {
    const target = sorted[i % sorted.length];
    if (target !== undefined) {
      target.floorVal += 1;
    }
  }
}

function subtractExcessRemainder(shares: Share[], excess: number): void {
  const sortedAsc = [...shares].sort((a, b) => {
    const diff = a.remainder - b.remainder;
    return Math.abs(diff) > 1e-12 ? diff : b.index - a.index;
  });
  let toSubtract = excess;
  for (const target of sortedAsc) {
    if (toSubtract === 0) {
      break;
    }
    if (target.floorVal > 0) {
      target.floorVal -= 1;
      toSubtract -= 1;
    }
  }
}

function hamiltonDistribute(
  total: number,
  entries: readonly { id: string; weight: number }[]
): Map<string, number> {
  if (entries.length === 0) {
    return new Map<string, number>();
  }
  const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
  if (totalWeight <= 0) {
    return distributeEqualZeroWeight(total, entries);
  }
  const shares: Share[] = entries.map((entry, index) => {
    const exact = (total * entry.weight) / totalWeight;
    const floorVal = Math.floor(exact);
    return { id: entry.id, index, weight: entry.weight, floorVal, remainder: exact - floorVal };
  });
  const initialSum = shares.reduce((sum, s) => sum + s.floorVal, 0);
  if (initialSum < total) {
    addPositiveRemainder(shares, total - initialSum);
  } else if (initialSum > total) {
    subtractExcessRemainder(shares, initialSum - total);
  }
  return buildShareResultMap(shares, total);
}

function buildShareResultMap(shares: Share[], expectedTotal: number): Map<string, number> {
  const result = new Map<string, number>();
  let finalSum = 0;
  for (const share of shares) {
    finalSum += share.floorVal;
    result.set(share.id, share.floorVal);
  }
  if (finalSum !== expectedTotal) {
    throw new Error(
      `Internal allocation invariant failed: expected ${String(expectedTotal)}, got ${String(finalSum)}`
    );
  }
  return result;
}

function normalizeWeights(
  weights: AllocationWeight[]
): { id: string; weight: number; minAmount: number }[] {
  const seenIds = new Set<string>();
  return weights.map((entry) => {
    if (entry.id.trim().length === 0) {
      throw new Error("Allocation item id must be non-empty.");
    }
    if (seenIds.has(entry.id)) {
      throw new Error(`Duplicate allocation item id: "${entry.id}".`);
    }
    seenIds.add(entry.id);
    if (!Number.isFinite(entry.weight) || entry.weight < 0) {
      throw new RangeError(
        `Weight for "${entry.id}" must be a finite non-negative number, received: ${String(entry.weight)}`
      );
    }
    const minAmount = entry.minAmount ?? 0;
    if (!Number.isInteger(minAmount) || minAmount < 0) {
      throw new RangeError(
        `minAmount for "${entry.id}" must be a non-negative integer, received: ${String(minAmount)}`
      );
    }
    return { id: entry.id, weight: entry.weight, minAmount };
  });
}

function distributeNormalizedWeights(
  cap: number,
  normalized: { id: string; weight: number; minAmount: number }[],
  totalMin: number
): Map<string, number> {
  if (totalMin > cap) {
    return hamiltonDistribute(
      cap,
      normalized.map((item) => ({ id: item.id, weight: item.minAmount }))
    );
  }
  const distributed = hamiltonDistribute(
    cap - totalMin,
    normalized.map((item) => ({ id: item.id, weight: item.weight }))
  );
  const finalMap = new Map<string, number>();
  for (const item of normalized) {
    finalMap.set(item.id, item.minAmount + (distributed.get(item.id) ?? 0));
  }
  return finalMap;
}

/**
 * Allocates an exact integer rupee cap across weighted items using the Largest Remainder (Hamilton) method.
 */
export function allocateIntegerRupees(
  cap: number,
  weights: AllocationWeight[]
): Map<string, number> {
  if (!Number.isInteger(cap) || cap < 0) {
    throw new RangeError(`Budget cap must be a non-negative integer, received: ${String(cap)}`);
  }
  if (weights.length === 0) {
    if (cap === 0) return new Map<string, number>();
    throw new Error("Cannot allocate a positive cap across zero weight items.");
  }
  const normalized = normalizeWeights(weights);
  const totalMin = normalized.reduce((sum, item) => sum + item.minAmount, 0);
  return distributeNormalizedWeights(cap, normalized, totalMin);
}

export { rebalancePlanBudget } from "./allocatorRebalance";
