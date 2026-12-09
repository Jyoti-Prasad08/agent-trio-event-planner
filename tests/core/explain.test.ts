import { describe, expect, it } from "vitest";
import { explainPlanItem } from "../../src/lib/core/explain";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import type { EventInput, Plan, Violation } from "../../src/lib/core/schemas";
import { VERIFIER_RULES, verifyPlan } from "../../src/lib/core/verifier";

const TODAY = "2026-12-09";

describe("explain (Item-Level Rule Provenance)", () => {
  it("reports concrete satisfied rules on clean schedule, budget, and checklist items", () => {
    const input: EventInput = {
      eventType: "Corporate Summit",
      eventDate: "2026-12-23",
      budget: 150000,
      guestCount: 120,
      venueType: "outdoor",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
    const violations = verifyPlan(input, plan, taskGraph, TODAY);
    expect(violations).toEqual([]);

    const setupBlock = plan.schedule[0];
    expect(setupBlock).toBeDefined();
    if (setupBlock !== undefined) {
      const schExplain = explainPlanItem(
        setupBlock.id,
        input,
        plan,
        violations,
        TODAY
      );
      expect(schExplain.itemType).toBe("schedule");
      expect(schExplain.violatedRules).toEqual([]);
      expect(
        schExplain.satisfiedRules.map((s) => s.rule)
      ).toContain(VERIFIER_RULES.SCHEDULE_TIME_BOUNDS);
      expect(
        schExplain.satisfiedRules.map((s) => s.rule)
      ).toContain(VERIFIER_RULES.SCHEDULE_OVERLAP);
      expect(
        schExplain.satisfiedRules.map((s) => s.rule)
      ).toContain(VERIFIER_RULES.SCHEDULE_BUFFER_SHORT);
      expect(
        schExplain.satisfiedRules.map((s) => s.rule)
      ).toContain(VERIFIER_RULES.SCHEDULE_MISSING_SETUP);
    }

    const contingencyItem = plan.budget.find((b) => b.id === "bud-contingency");
    expect(contingencyItem).toBeDefined();
    if (contingencyItem !== undefined) {
      const budExplain = explainPlanItem(
        contingencyItem.id,
        input,
        plan,
        violations,
        TODAY
      );
      expect(budExplain.itemType).toBe("budget");
      expect(budExplain.violatedRules).toEqual([]);
      const overCapReason = budExplain.satisfiedRules.find(
        (s) => s.rule === VERIFIER_RULES.BUDGET_OVER_CAP
      );
      expect(overCapReason?.reason).toContain("1,50,000");
      expect(
        budExplain.satisfiedRules.map((s) => s.rule)
      ).toContain(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);
    }

    const weatherTask = plan.checklist.find((c) => /canopy|rain/i.test(c.task));
    expect(weatherTask).toBeDefined();
    if (weatherTask !== undefined) {
      const chkExplain = explainPlanItem(
        weatherTask.id,
        input,
        plan,
        violations,
        TODAY
      );
      expect(chkExplain.itemType).toBe("checklist");
      expect(chkExplain.violatedRules).toEqual([]);
      const rules = chkExplain.satisfiedRules.map((s) => s.rule);
      expect(rules).toContain(VERIFIER_RULES.CHECKLIST_OWNER_MISSING);
      expect(rules).toContain(VERIFIER_RULES.CHECKLIST_DAG_CYCLE);
      expect(rules).toContain(VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE);
      expect(rules).toContain(VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER);
    }
  });

  it("reports violated rules (including Devil's Advocate findings) on flawed items across all sections", () => {
    const input: EventInput = {
      eventType: "Tech Workshop",
      eventDate: "2026-12-12", // 3 days away
      budget: 50000,
      guestCount: 40,
      venueType: "indoor",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);

    const flawedPlan: Plan = {
      schedule: [
        ...plan.schedule.slice(0, 1),
        {
          ...(plan.schedule[1] ?? {
            id: "sch-2",
            startTime: "09:00",
            endTime: "10:00",
            title: "Session",
            owner: "Lead",
            location: "Hall",
            category: "session" as const,
            note: "",
          }),
          // Overlap with setup block sch-1
          startTime: "08:40",
          endTime: "10:00",
        },
        ...plan.schedule.slice(2),
      ],
      budget: plan.budget.map((b) =>
        b.id === "bud-contingency" ? { ...b, allocated: 1000 } : b
      ),
      checklist: plan.checklist.map((c, idx) =>
        idx === 0
          ? { ...c, owner: "", leadTimeDays: 10, dueOffsetDays: -10 }
          : c
      ),
    };

    const verifierViolations = verifyPlan(input, flawedPlan, taskGraph, TODAY);
    const daFinding: Violation = {
      id: "da-1",
      severity: "warning",
      rule: "DA_ACCESSIBILITY_CHECK",
      category: "accessibility",
      targetStepId: "step-schedule",
      itemIds: ["sch-2"],
      message: "Verify ramp access before session starts.",
      suggestedFix: "Add accessibility check note.",
      source: "devils_advocate",
    };
    const allViolations = [...verifierViolations, daFinding];

    const schExplain = explainPlanItem(
      "sch-2",
      input,
      flawedPlan,
      allViolations,
      TODAY
    );
    expect(schExplain.violatedRules.map((v) => v.rule)).toContain(
      VERIFIER_RULES.SCHEDULE_OVERLAP
    );
    expect(schExplain.violatedRules.map((v) => v.rule)).toContain(
      "DA_ACCESSIBILITY_CHECK"
    );
    expect(
      schExplain.satisfiedRules.map((s) => s.rule)
    ).not.toContain(VERIFIER_RULES.SCHEDULE_OVERLAP);

    const budExplain = explainPlanItem(
      "bud-contingency",
      input,
      flawedPlan,
      allViolations,
      TODAY
    );
    expect(budExplain.violatedRules.map((v) => v.rule)).toContain(
      VERIFIER_RULES.BUDGET_CONTINGENCY_LOW
    );
    expect(
      budExplain.satisfiedRules.map((s) => s.rule)
    ).not.toContain(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);

    const firstTask = flawedPlan.checklist[0];
    expect(firstTask).toBeDefined();
    if (firstTask !== undefined) {
      const chkExplain = explainPlanItem(
        firstTask.id,
        input,
        flawedPlan,
        allViolations,
        TODAY
      );
      const violatedIds = chkExplain.violatedRules.map((v) => v.rule);
      expect(violatedIds).toContain(VERIFIER_RULES.CHECKLIST_OWNER_MISSING);
      expect(violatedIds).toContain(
        VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE
      );
      expect(
        chkExplain.satisfiedRules.map((s) => s.rule)
      ).not.toContain(VERIFIER_RULES.CHECKLIST_OWNER_MISSING);
      expect(
        chkExplain.satisfiedRules.map((s) => s.rule)
      ).not.toContain(VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE);
    }
  });

  it("throws a descriptive error when given an unknown itemId", () => {
    const input: EventInput = {
      eventType: "Birthday Party",
      eventDate: "2026-12-23",
      budget: 20000,
      guestCount: 25,
      venueType: "indoor",
    };
    const { plan } = generateFallbackPlan(input, TODAY);
    expect(() =>
      explainPlanItem("nonexistent-id", input, plan, [], TODAY)
    ).toThrow(/nonexistent-id/);
  });
});
