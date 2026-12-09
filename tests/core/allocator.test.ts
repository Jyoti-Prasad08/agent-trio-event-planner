import { describe, expect, it } from "vitest";
import { allocateIntegerRupees, rebalancePlanBudget } from "../../src/lib/core/allocator";
import type { BudgetItem } from "../../src/lib/core/schemas";

describe("allocateIntegerRupees (Hamilton / Largest Remainder Method)", () => {
  const sampleCaps = [1000, 1007, 5000, 150000, 50000000];

  it.each(sampleCaps)("allocates exact non-negative integers summing to ₹%i", (cap) => {
    const weights = [
      { id: "bud-venue", weight: 35 },
      { id: "bud-catering", weight: 30 },
      { id: "bud-av", weight: 15 },
      { id: "bud-decor", weight: 10 },
      { id: "bud-contingency", weight: 10 },
    ];

    const result = allocateIntegerRupees(cap, weights);
    const values = Array.from(result.values());
    const sum = values.reduce((acc, v) => acc + v, 0);

    expect(sum).toBe(cap);
    for (const val of values) {
      expect(Number.isInteger(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(0);
    }
  });

  it("handles prime cap ₹1,007 with uneven prime weights cleanly", () => {
    const result = allocateIntegerRupees(1007, [
      { id: "bud-a", weight: 17 },
      { id: "bud-b", weight: 19 },
      { id: "bud-c", weight: 23 },
      { id: "bud-d", weight: 7 },
    ]);

    const sum = Array.from(result.values()).reduce((a, b) => a + b, 0);
    expect(sum).toBe(1007);
    expect(result.get("bud-c")).toBeGreaterThan(result.get("bud-b") ?? 0);
    expect(result.get("bud-b")).toBeGreaterThan(result.get("bud-a") ?? 0);
    expect(result.get("bud-a")).toBeGreaterThan(result.get("bud-d") ?? 0);
  });

  it("respects minAmount floors when totalMin <= cap", () => {
    const result = allocateIntegerRupees(1007, [
      { id: "bud-venue", weight: 50, minAmount: 400 },
      { id: "bud-catering", weight: 30, minAmount: 200 },
      { id: "bud-contingency", weight: 20, minAmount: 101 },
    ]);

    expect(result.get("bud-venue")).toBeGreaterThanOrEqual(400);
    expect(result.get("bud-catering")).toBeGreaterThanOrEqual(200);
    expect(result.get("bud-contingency")).toBeGreaterThanOrEqual(101);
    const sum = Array.from(result.values()).reduce((a, b) => a + b, 0);
    expect(sum).toBe(1007);
  });

  it("scales proportionally if minAmount sum exceeds tight cap", () => {
    const result = allocateIntegerRupees(1000, [
      { id: "bud-a", weight: 1, minAmount: 900 },
      { id: "bud-b", weight: 1, minAmount: 600 },
    ]);

    expect(result.get("bud-a")).toBe(600);
    expect(result.get("bud-b")).toBe(400);
  });

  it("handles all-zero weights by distributing equally with integer remainders", () => {
    const result = allocateIntegerRupees(1007, [
      { id: "bud-1", weight: 0 },
      { id: "bud-2", weight: 0 },
      { id: "bud-3", weight: 0 },
    ]);

    expect(result.get("bud-1")).toBe(336);
    expect(result.get("bud-2")).toBe(336);
    expect(result.get("bud-3")).toBe(335);
    const total =
      (result.get("bud-1") ?? 0) + (result.get("bud-2") ?? 0) + (result.get("bud-3") ?? 0);
    expect(total).toBe(1007);
  });

  it("handles zero cap cleanly", () => {
    const result = allocateIntegerRupees(0, [
      { id: "bud-1", weight: 10 },
      { id: "bud-2", weight: 20 },
    ]);
    expect(result.get("bud-1")).toBe(0);
    expect(result.get("bud-2")).toBe(0);
  });

  it("throws on negative cap, duplicate IDs, or negative weights", () => {
    expect(() => allocateIntegerRupees(-1, [{ id: "bud-1", weight: 1 }])).toThrow();
    expect(() =>
      allocateIntegerRupees(1000, [
        { id: "bud-1", weight: 1 },
        { id: "bud-1", weight: 2 },
      ])
    ).toThrow();
    expect(() => allocateIntegerRupees(1000, [{ id: "bud-1", weight: -5 }])).toThrow();
  });
});

describe("rebalancePlanBudget", () => {
  const baseItems: BudgetItem[] = [
    {
      id: "bud-venue",
      category: "Venue & Staging",
      allocated: 60000,
      rationale: "Main auditorium rental",
    },
    {
      id: "bud-food",
      category: "Catering & Water",
      allocated: 80000,
      rationale: "Lunch and hydration",
    },
    {
      id: "bud-av",
      category: "AV & Power",
      allocated: 30000,
      rationale: "Sound system and backup genset",
    },
    {
      id: "bud-contingency",
      category: "Contingency Reserve",
      allocated: 5000,
      rationale: "Emergency buffer",
    },
  ];

  it.each([1000, 1007, 5000, 150000, 50000000])(
    "preserves IDs, guarantees >= 10% contingency, zero negatives, and exact sum for ₹%i",
    (cap) => {
      const rebalanced = rebalancePlanBudget(baseItems, cap);

      expect(rebalanced.map((i) => i.id)).toEqual(baseItems.map((i) => i.id));
      const sum = rebalanced.reduce((acc, item) => acc + item.allocated, 0);
      expect(sum).toBe(cap);

      for (const item of rebalanced) {
        expect(Number.isInteger(item.allocated)).toBe(true);
        expect(item.allocated).toBeGreaterThanOrEqual(0);
      }

      const contingency = rebalanced.find((i) => i.id === "bud-contingency");
      expect(contingency).toBeDefined();
      expect((contingency?.allocated ?? 0) * 100).toBeGreaterThanOrEqual(cap * 10);
    }
  );

  it("preserves a higher-than-10% contingency share if already above floor", () => {
    const highContingency: BudgetItem[] = [
      { id: "bud-venue", category: "Venue", allocated: 700, rationale: "Room" },
      {
        id: "bud-contingency",
        category: "Contingency",
        allocated: 300,
        rationale: "Buffer",
      },
    ];

    const rebalanced = rebalancePlanBudget(highContingency, 1000);
    const contingency = rebalanced.find((i) => i.id === "bud-contingency");
    expect(contingency?.allocated).toBe(300);
    expect(rebalanced.reduce((a, b) => a + b.allocated, 0)).toBe(1000);
  });

  it("adds a contingency item if missing while preserving all existing IDs", () => {
    const noContingency: BudgetItem[] = [
      { id: "bud-venue", category: "Venue", allocated: 800, rationale: "Hall" },
      { id: "bud-snacks", category: "Snacks", allocated: 400, rationale: "Tea" },
    ];

    const rebalanced = rebalancePlanBudget(noContingency, 1007);
    expect(rebalanced.some((i) => i.id === "bud-venue")).toBe(true);
    expect(rebalanced.some((i) => i.id === "bud-snacks")).toBe(true);
    const contingency = rebalanced.find((i) => /contingency/i.test(i.category));
    expect(contingency).toBeDefined();
    expect((contingency?.allocated ?? 0) * 100).toBeGreaterThanOrEqual(1007 * 10);
    expect(rebalanced.reduce((a, b) => a + b.allocated, 0)).toBe(1007);
  });
});
