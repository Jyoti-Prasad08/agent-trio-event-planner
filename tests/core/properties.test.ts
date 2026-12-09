import { describe, expect, it } from "vitest";
import { allocateIntegerRupees, rebalancePlanBudget } from "../../src/lib/core/allocator";
import { validateTaskGraphDag } from "../../src/lib/core/dag";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import { CONTINGENCY_REGEX } from "../../src/lib/core/rulesCatalog";
import type { Archetype, BudgetItem, EventInput, VenueType } from "../../src/lib/core/schemas";
import { verifyPlan } from "../../src/lib/core/verifier";

const TODAY = "2026-12-09";

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 12) - 1, (d ?? 9) + days));
  return dt.toISOString().slice(0, 10);
}

const ARCHETYPE_EVENT_TYPES: Readonly<Record<Archetype, string>> = {
  fest: "Annual College Tech Fest",
  workshop: "Hands-on AI Engineering Workshop",
  wedding: "Evening Wedding Reception",
  corporate: "Quarterly Leadership Offsite",
  birthday: "Milestone Birthday Dinner",
  community: "Neighborhood Cultural Meetup",
};

const PRIME_AND_BOUNDARY_CAPS = [
  1_000, 1_007, 1_009, 7_919, 25_013, 99_991, 250_007, 1_000_003, 50_000_000,
] as const;

const LINE_COUNTS = [1, 2, 3, 5, 7, 10] as const;

describe("Core allocator & rebalance property matrix (50+ combinations)", () => {
  it("preserves exact integer sum === cap, non-negativity, and >= 10% contingency across 54 cap x lineCount combinations", () => {
    let comboCount = 0;

    for (const cap of PRIME_AND_BOUNDARY_CAPS) {
      for (const lineCount of LINE_COUNTS) {
        comboCount += 1;

        // 1. Direct allocateIntegerRupees property check
        const weights = Array.from({ length: lineCount }, (_, idx) => ({
          id: idx === lineCount - 1 ? "bud-contingency" : `bud-line-${String(idx + 1)}`,
          weight: (idx + 1) * 7 + (cap % 11),
        }));
        const allocated = allocateIntegerRupees(cap, weights);
        const allocValues = [...allocated.values()];
        expect(allocValues).toHaveLength(lineCount);
        for (const val of allocValues) {
          expect(Number.isInteger(val)).toBe(true);
          expect(val).toBeGreaterThanOrEqual(0);
        }
        expect(allocValues.reduce((sum, v) => sum + v, 0)).toBe(cap);

        // 2. rebalancePlanBudget property check
        const seedItems: BudgetItem[] = weights.map((w, idx) => ({
          id: w.id,
          category: idx === lineCount - 1 ? "Contingency Reserve" : `Category ${String(idx + 1)}`,
          allocated: w.weight * 100,
          rationale: "Property test line",
        }));
        const rebalanced = rebalancePlanBudget(seedItems, cap, 0.1);
        const total = rebalanced.reduce((sum, item) => sum + item.allocated, 0);
        expect(total).toBe(cap);
        for (const item of rebalanced) {
          expect(Number.isInteger(item.allocated)).toBe(true);
          expect(item.allocated).toBeGreaterThanOrEqual(0);
        }
        const contingencyTotal = rebalanced
          .filter((b) => CONTINGENCY_REGEX.test(b.category) || CONTINGENCY_REGEX.test(b.id))
          .reduce((sum, b) => sum + b.allocated, 0);
        const minContingency = Math.min(cap, Math.ceil(cap * 0.1 - 1e-9));
        expect(contingencyTotal).toBeGreaterThanOrEqual(minContingency);
      }
    }

    expect(comboCount).toBe(54);
  });
});

describe("Fallback planner exhaustive archetype x venue x scale x timeline matrix", () => {
  const archetypes: readonly Archetype[] = [
    "fest",
    "workshop",
    "wedding",
    "corporate",
    "birthday",
    "community",
  ];
  const venues: readonly VenueType[] = ["indoor", "outdoor", "hybrid"];
  const guestScales = [5, 50, 100, 5000] as const;
  const timelinesDays = [2, 7, 60] as const;

  const verifyCombo = ({
    archetype,
    venueType,
    guestCount,
    days,
  }: {
    archetype: Archetype;
    venueType: VenueType;
    guestCount: number;
    days: number;
  }): void => {
    const input: EventInput = {
      eventType: ARCHETYPE_EVENT_TYPES[archetype],
      eventDate: addDaysIso(TODAY, days),
      budget: Math.max(1_000, guestCount * 300),
      guestCount,
      venueType,
      notes: "Standard AV and vegetarian meals.",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
    expect(validateTaskGraphDag(taskGraph).valid).toBe(true);
    const blocking = verifyPlan(input, plan, taskGraph, TODAY).filter(
      (v) => v.severity === "blocking"
    );
    expect(blocking).toEqual([]);
  };

  it("produces 0 blocking violations and valid DAGs across all 216 combinations", () => {
    const matrix = archetypes.flatMap((archetype) =>
      venues.flatMap((venueType) =>
        guestScales.flatMap((guestCount) =>
          timelinesDays.map((days) => ({ archetype, venueType, guestCount, days }))
        )
      )
    );
    for (const c of matrix) {
      verifyCombo(c);
    }
    expect(matrix).toHaveLength(216);
  });
});
