import { describe, expect, it } from "vitest";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import { runWhatIfScenarios } from "../../src/lib/core/scenarios";
import type { EventInput } from "../../src/lib/core/schemas";
import { VERIFIER_RULES } from "../../src/lib/core/verifier";

const TODAY = "2026-12-09";

describe("scenarios (Zero-LLM What-If Stress Tester)", () => {
  it("detects BUDGET_OVER_CAP on -15% budget cut for a fully allocated plan", () => {
    const input: EventInput = {
      eventType: "Corporate Summit",
      eventDate: "2026-12-23",
      budget: 100000,
      guestCount: 50,
      venueType: "indoor",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
    const reports = runWhatIfScenarios(input, plan, taskGraph, TODAY);

    expect(reports).toHaveLength(4);
    const budgetCut = reports.find((r) => r.label === "Budget Cut (-15% budget)");
    expect(budgetCut).toBeDefined();
    expect(budgetCut?.mutatedInput.budget).toBe(85000);
    expect(budgetCut?.baselineBlockingCount).toBe(0);
    expect(budgetCut?.scenarioBlockingCount).toBeGreaterThan(0);
    expect(budgetCut?.status).toBe("breaks");
    expect(
      budgetCut?.newlyBrokenViolations.some(
        (v) => v.rule === VERIFIER_RULES.BUDGET_OVER_CAP
      )
    ).toBe(true);
  });

  it("crosses 100-guest threshold on +20% surge from 90 guests and triggers CHECKLIST_SAFETY_CROWD", () => {
    const input: EventInput = {
      eventType: "Community Meetup",
      eventDate: "2026-12-23",
      budget: 50000,
      guestCount: 90,
      venueType: "indoor",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
    const reports = runWhatIfScenarios(input, plan, taskGraph, TODAY);

    const guestSurge = reports.find(
      (r) => r.label === "Guest Surge (+20% guests)"
    );
    expect(guestSurge).toBeDefined();
    expect(guestSurge?.mutatedInput.guestCount).toBe(108);
    expect(guestSurge?.status).toBe("breaks");
    expect(
      guestSurge?.newlyBrokenViolations.some(
        (v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_CROWD
      )
    ).toBe(true);
    expect(guestSurge?.stillPassingCount).toBe(15);
  });

  it("evaluates combined stress and compressed timeline, omitting timeline compression when <= 2 days remain", () => {
    const farInput: EventInput = {
      eventType: "Tech Workshop",
      eventDate: "2026-12-23", // 14 days away
      budget: 60000,
      guestCount: 30,
      venueType: "indoor",
    };
    const farPlan = generateFallbackPlan(farInput, TODAY);
    const farReports = runWhatIfScenarios(
      farInput,
      farPlan.plan,
      farPlan.taskGraph,
      TODAY
    );
    expect(farReports).toHaveLength(4);

    const guestSurgeFar = farReports.find((r) => r.id === "guest-surge");
    expect(guestSurgeFar?.mutatedInput.guestCount).toBe(36);
    expect(guestSurgeFar?.status).toBe("resilient");
    expect(guestSurgeFar?.stillPassingCount).toBe(16);

    const compressed = farReports.find((r) => r.id === "compressed-timeline");
    expect(compressed?.mutatedInput.eventDate).toBe("2026-12-16"); // 7 days from 2026-12-09
    expect(compressed?.status).toBe("breaks");
    expect(
      compressed?.newlyBrokenViolations.some(
        (v) => v.rule === VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE
      )
    ).toBe(true);

    const urgentInput: EventInput = {
      eventType: "Tech Workshop",
      eventDate: "2026-12-11", // 2 days away
      budget: 60000,
      guestCount: 30,
      venueType: "indoor",
    };
    const urgentPlan = generateFallbackPlan(urgentInput, TODAY);
    const urgentReports = runWhatIfScenarios(
      urgentInput,
      urgentPlan.plan,
      urgentPlan.taskGraph,
      TODAY
    );
    expect(urgentReports).toHaveLength(3);
    expect(
      urgentReports.some((r) => r.id === "compressed-timeline")
    ).toBe(false);
  });

  it("caps guest surge at 50,000 and floors budget cut at 1,000", () => {
    const extremeInput: EventInput = {
      eventType: "Community Gathering",
      eventDate: "2026-12-23",
      budget: 1000,
      guestCount: 48000,
      venueType: "outdoor",
    };
    const { taskGraph, plan } = generateFallbackPlan(extremeInput, TODAY);
    const reports = runWhatIfScenarios(extremeInput, plan, taskGraph, TODAY);
    const combined = reports.find((r) => r.id === "combined-stress");
    expect(combined?.mutatedInput.guestCount).toBe(50000);
    expect(combined?.mutatedInput.budget).toBe(1000);
  });
});
