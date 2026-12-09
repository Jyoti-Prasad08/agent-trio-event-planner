import { describe, expect, it, vi } from "vitest";
import { allocateIntegerRupees, rebalancePlanBudget } from "../../src/lib/core/allocator";
import { validateChecklistDag, validateTaskGraphDag } from "../../src/lib/core/dag";
import {
  diffDays,
  isPastDate,
  minutesToHHMM,
  parseIsoDateToUtcDay,
  parseTimeToMinutes,
} from "../../src/lib/core/dates";
import { explainPlanItem } from "../../src/lib/core/explain";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import { runWhatIfScenarios } from "../../src/lib/core/scenarios";
import { isValidCalendarDate, validateEventDateNotPast } from "../../src/lib/core/schemas";
import { verifyPlan } from "../../src/lib/core/verifier";
import {
  escapeIcsText,
  exportToICS,
  exportToMarkdown,
  triggerDownload,
} from "../../src/lib/export/exportPlan";
import { formatDisplayDate, formatInr, formatTime12h } from "../../src/lib/export/format";
import { escapeMarkdownCell } from "../../src/lib/export/markdownSections";

const TODAY = "2026-12-09";

function mustGet<T>(value: T | undefined | null, label = "value"): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

describe("Core allocator, dates, DAG, scenarios, and export edge cases", () => {
  it("handles allocator edge cases: empty entries, zero weights, minAmount, excess subtraction, and invalid args", () => {
    expect(allocateIntegerRupees(0, []).size).toBe(0);
    expect(() => allocateIntegerRupees(1000, [])).toThrow();

    const equalMap = allocateIntegerRupees(10, [
      { id: "a", weight: 0 },
      { id: "b", weight: 0 },
      { id: "c", weight: 0 },
    ]);
    expect(equalMap.get("a")).toBe(4);
    expect(equalMap.get("b")).toBe(3);
    expect(equalMap.get("c")).toBe(3);

    const minMap = allocateIntegerRupees(100, [
      { id: "a", weight: 1, minAmount: 60 },
      { id: "b", weight: 9, minAmount: 10 },
    ]);
    expect((minMap.get("a") ?? 0) >= 60).toBe(true);
    expect((minMap.get("a") ?? 0) + (minMap.get("b") ?? 0)).toBe(100);

    // minAmount sum exceeds total -> triggers subtractExcessRemainder path
    const excessMap = allocateIntegerRupees(50, [
      { id: "a", weight: 1, minAmount: 40 },
      { id: "b", weight: 1, minAmount: 40 },
    ]);
    expect((excessMap.get("a") ?? 0) + (excessMap.get("b") ?? 0)).toBe(50);

    expect(() => allocateIntegerRupees(-1, [{ id: "a", weight: 1 }])).toThrow(RangeError);
    expect(() => allocateIntegerRupees(100, [{ id: "a", weight: -1 }])).toThrow(RangeError);
    expect(() => allocateIntegerRupees(100, [{ id: "a", weight: 1, minAmount: -5 }])).toThrow(
      RangeError
    );
    expect(() => allocateIntegerRupees(100, [{ id: "  ", weight: 1 }])).toThrow();
    expect(() =>
      allocateIntegerRupees(100, [
        { id: "a", weight: 1 },
        { id: "a", weight: 2 },
      ])
    ).toThrow();
  });

  it("handles rebalancePlanBudget edge cases: cap=0, auto-contingency, single item, and proportional sufficient contingency", () => {
    const zeroCap = rebalancePlanBudget(
      [{ id: "bud-1", category: "Venue", allocated: 500, rationale: "Hall" }],
      0
    );
    expect(zeroCap.reduce((s, b) => s + b.allocated, 0)).toBe(0);

    const singleContingency = rebalancePlanBudget(
      [{ id: "bud-c", category: "Contingency Reserve", allocated: 100, rationale: "All" }],
      5000,
      0.1
    );
    expect(singleContingency[0]?.allocated).toBe(5000);

    const zeroWeightRebalance = rebalancePlanBudget(
      [
        { id: "bud-1", category: "Venue", allocated: 0, rationale: "Hall" },
        { id: "bud-contingency", category: "Contingency Reserve", allocated: 0, rationale: "Res" },
      ],
      1000,
      0.1
    );
    expect(zeroWeightRebalance.reduce((s, b) => s + b.allocated, 0)).toBe(1000);

    const autoContingency = rebalancePlanBudget(
      [
        { id: "bud-av", category: "Audio Equipment", allocated: 9000, rationale: "AV" },
        { id: "bud-lights", category: "Lighting", allocated: 1000, rationale: "Lights" },
      ],
      10000,
      0.1
    );
    expect(autoContingency.some((b) => b.id === "bud-contingency")).toBe(true);
    expect(autoContingency.reduce((s, b) => s + b.allocated, 0)).toBe(10000);

    const alreadySufficient = rebalancePlanBudget(
      [
        { id: "bud-1", category: "Venue", allocated: 5000, rationale: "Hall" },
        {
          id: "bud-contingency",
          category: "Contingency Reserve",
          allocated: 5000,
          rationale: "Reserve",
        },
      ],
      10000,
      0.1
    );
    expect(alreadySufficient.find((b) => b.id === "bud-contingency")?.allocated).toBe(5000);

    expect(() => rebalancePlanBudget([], -10)).toThrow(RangeError);
    expect(() => rebalancePlanBudget([], 1000, 1.5)).toThrow(RangeError);
  });

  it("validates calendar date and time boundary error cases", () => {
    expect(isValidCalendarDate("2026-02-29")).toBe(false);
    expect(isValidCalendarDate("2024-02-29")).toBe(true);
    expect(isValidCalendarDate("2026-13-01")).toBe(false);
    expect(isValidCalendarDate("not-a-date")).toBe(false);
    expect(validateEventDateNotPast("2026-02-29", TODAY)).toBe(false);
    expect(isPastDate("2026-12-01", TODAY)).toBe(true);
    expect(diffDays(TODAY, "2026-12-12")).toBe(3);

    expect(() => parseIsoDateToUtcDay("bad")).toThrow();
    expect(parseTimeToMinutes("25:99")).toBeNull();
    expect(() => minutesToHHMM(1500)).toThrow();
  });

  it("catches DAG duplicate IDs, self-dependencies, unknown deps, and invalid audit count", () => {
    const badDag = validateTaskGraphDag({
      steps: [
        {
          id: "s1",
          title: "A",
          assignedTo: "workhorse",
          deliverable: "budget",
          dependsOn: ["s1", "missing"],
          priority: "critical",
          constraints: ["c1"],
        },
        {
          id: "s1",
          title: "Dup",
          assignedTo: "devils_advocate",
          deliverable: "audit",
          dependsOn: [],
          priority: "high",
          constraints: ["c2"],
        },
      ],
    });
    expect(badDag.valid).toBe(false);
    expect(badDag.errors.length).toBeGreaterThan(0);

    const noAudit = validateTaskGraphDag({
      steps: [
        {
          id: "s1",
          title: "A",
          assignedTo: "workhorse",
          deliverable: "budget",
          dependsOn: [],
          priority: "critical",
          constraints: ["c1"],
        },
      ],
    });
    expect(validateTaskGraphDag({ steps: [] }).valid).toBe(false);
    expect(
      validateTaskGraphDag({
        steps: [
          {
            id: " ",
            title: "Empty id",
            assignedTo: "devils_advocate",
            deliverable: "budget",
            dependsOn: ["x", "x"],
            priority: "normal",
            constraints: ["c"],
          },
          {
            id: "s-aud",
            title: "Bad audit owner",
            assignedTo: "workhorse",
            deliverable: "audit",
            dependsOn: [],
            priority: "normal",
            constraints: ["c"],
          },
        ],
      }).valid
    ).toBe(false);

    expect(noAudit.valid).toBe(false);
  });

  it("covers explainPlanItem unknown item error, scenarios on short lead & tight budget, and export modes", () => {
    const tightInput = {
      eventType: "Short Lead Birthday",
      eventDate: "2026-12-11", // 2 days away
      budget: 5000,
      guestCount: 50,
      venueType: "outdoor" as const,
      notes: "2-hour vegetarian celebration with livestream\rLine 2",
    };
    const { taskGraph, plan } = generateFallbackPlan(tightInput, TODAY);
    const halfDayWorkshop = generateFallbackPlan(
      {
        eventType: "AI Coding Workshop",
        eventDate: "2026-12-11",
        budget: 20000,
        guestCount: 40,
        venueType: "hybrid",
        notes: "half-day hands-on session",
      },
      TODAY
    );
    expect(halfDayWorkshop.plan.schedule.length).toBeGreaterThan(0);

    const scenarios = runWhatIfScenarios(tightInput, plan, taskGraph, TODAY);
    expect(scenarios.length).toBeGreaterThan(0);

    const firstBudget = mustGet(plan.budget[0], "budget 0");
    const contingencyBudget = mustGet(
      plan.budget.find((b) => /contingency/i.test(b.id)),
      "contingency budget"
    );
    const firstSchedule = mustGet(plan.schedule[0], "schedule 0");
    const firstChecklist = mustGet(plan.checklist[0], "checklist 0");

    const explainedBud = explainPlanItem(firstBudget.id, tightInput, plan, [], TODAY);
    const explainedCont = explainPlanItem(contingencyBudget.id, tightInput, plan, [], TODAY);
    const explainedSch = explainPlanItem(firstSchedule.id, tightInput, plan, [], TODAY);
    const explainedChk = explainPlanItem(firstChecklist.id, tightInput, plan, [], TODAY);
    const explainedWithViol = explainPlanItem(
      firstBudget.id,
      tightInput,
      plan,
      [
        {
          id: "v-e1",
          severity: "blocking",
          rule: "BUDGET_OVER_CAP",
          category: "budget",
          targetStepId: "s1",
          itemIds: [firstBudget.id],
          message: "Over",
          suggestedFix: "Fix",
          source: "verifier",
        },
        {
          id: "v-e2",
          severity: "warning",
          rule: "BUDGET_PER_GUEST_MIN",
          category: "budget",
          targetStepId: "s1",
          itemIds: [],
          message: "Tight",
          suggestedFix: "Add sponsor",
          source: "verifier",
        },
      ],
      TODAY
    );
    expect(explainedBud.itemType).toBe("budget");
    expect(explainedCont.itemType).toBe("budget");
    expect(explainedSch.itemType).toBe("schedule");
    expect(explainedChk.itemType).toBe("checklist");
    expect(explainedWithViol.violatedRules.length).toBeGreaterThan(0);

    // Explain single-item schedule, middle block, and format helpers
    const singleSchPlan = { ...plan, schedule: [firstSchedule] };
    expect(explainPlanItem(firstSchedule.id, tightInput, singleSchPlan, [], TODAY).itemType).toBe(
      "schedule"
    );
    if (plan.schedule[1]) {
      expect(explainPlanItem(plan.schedule[1].id, tightInput, plan, [], TODAY).itemType).toBe(
        "schedule"
      );
    }
    expect(formatDisplayDate("bad-date")).toBe("bad-date");
    expect(formatTime12h("bad")).toBe("bad");
    expect(formatTime12h("00:05")).toBe("12:05 AM");
    expect(formatTime12h("13:30")).toBe("1:30 PM");
    expect(formatInr(1500, 0)).toContain("1,500");
    expect(escapeMarkdownCell("+SUM(A1)")).toBe("\\+SUM(A1)");
    expect(escapeMarkdownCell("-1+2")).toBe("-1+2");
    expect(escapeMarkdownCell("@cmd")).toBe("\\@cmd");

    expect(() => explainPlanItem("non-existent", tightInput, plan, [], TODAY)).toThrow();

    const mixedResult = {
      input: tightInput,
      archetype: "birthday" as const,
      today: TODAY,
      mode: "mixed" as const,
      taskGraph,
      plan,
      violations: [
        {
          id: "v-unres",
          severity: "blocking" as const,
          rule: "BUDGET_OVER_CAP",
          category: "budget",
          targetStepId: "s1",
          itemIds: [firstBudget.id],
          message: "Over cap",
          suggestedFix: "Reduce",
          source: "verifier" as const,
        },
      ],
      unresolved: [
        {
          id: "v-unres",
          severity: "blocking" as const,
          rule: "BUDGET_OVER_CAP",
          category: "budget",
          targetStepId: "s1",
          itemIds: [firstBudget.id],
          message: "Over cap",
          suggestedFix: "Reduce",
          source: "verifier" as const,
        },
      ],
      roundTraces: [
        {
          round: 1,
          startedAt: "2026-12-09T00:00:00.000Z",
          durationMs: 5,
          deterministicViolationCount: 1,
          llmFindingCount: 0,
          firewallDroppedCount: 0,
          blockingCount: 1,
          warningCount: 0,
          rejectedStepIds: ["s1"],
          reworkedStepIds: [],
          fallbackUsed: false,
        },
      ],
      converged: false,
      totalDurationMs: 10,
    };
    expect(exportToMarkdown(mixedResult)).toContain("Agent Trio + Track A Mixed Fallback");
    expect(exportToMarkdown({ ...mixedResult, mode: "fallback_track_a" })).toContain(
      "Track A Deterministic Fallback"
    );
    const ics = exportToICS({
      ...mixedResult,
      plan: {
        ...plan,
        schedule: plan.schedule.map((s, i) =>
          i === 0
            ? {
                ...s,
                title:
                  "A very long schedule block title that definitely exceeds seventy five characters when folded in RFC 5545 output",
                note: "",
              }
            : s
        ),
      },
    });
    expect(ics).toContain("BEGIN:VCALENDAR");
  });

  it("covers triggerDownload in browser DOM environment", () => {
    const createObjSpy = vi.fn(() => "blob:mock-url");
    const revokeSpy = vi.fn();
    const clickMock = vi.fn();
    const appendSpy = vi.fn();
    const removeSpy = vi.fn();
    const linkMock = { href: "", download: "", hidden: false, click: clickMock };

    vi.stubGlobal("URL", { createObjectURL: createObjSpy, revokeObjectURL: revokeSpy });
    vi.stubGlobal("document", {
      createElement: () => linkMock,
      body: { appendChild: appendSpy, removeChild: removeSpy },
    });

    try {
      triggerDownload("hello", "test.txt", "text/plain");
      expect(createObjSpy).toHaveBeenCalledTimes(1);
      expect(linkMock.hidden).toBe(true);
      expect(clickMock).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith("blob:mock-url");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("covers explainPlanItem violated branches, checklistDag duplicates, scenarios break/at_risk, and ICS escaping", () => {
    const input = {
      eventType: "Outdoor Fest",
      eventDate: "2026-12-12", // 3 days away
      budget: 15000,
      guestCount: 95,
      venueType: "outdoor" as const,
      notes: "",
    };
    const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
    const brokenPlan = structuredClone(plan);
    brokenPlan.budget = [
      { id: "bud-1", category: "Venue", allocated: -10, rationale: "Neg" },
      { id: "bud-2", category: "Stage", allocated: 20000, rationale: "Over" },
    ];
    brokenPlan.schedule = [
      {
        id: "sch-a",
        startTime: "10:00",
        endTime: "11:00",
        title: "Session",
        owner: "A",
        location: "Main",
        category: "session",
        note: "",
      },
      {
        id: "sch-b",
        startTime: "10:30",
        endTime: "11:30",
        title: "Wrap",
        owner: "A",
        location: "Main",
        category: "wrap-up",
        note: "",
      },
    ];
    brokenPlan.checklist = [
      {
        id: "chk-a",
        phase: "pre-event",
        task: "Prep",
        owner: "Ops",
        dueOffsetDays: 2,
        leadTimeDays: 10,
        dependsOn: ["chk-b", "chk-b"],
        note: "",
      },
      {
        id: "chk-b",
        phase: "event-day",
        task: "Run",
        owner: "Ops",
        dueOffsetDays: 0,
        leadTimeDays: 0,
        dependsOn: ["chk-a", "missing-chk"],
        note: "",
      },
    ];

    const violations = verifyPlan(input, brokenPlan, taskGraph, TODAY);
    expect(
      explainPlanItem("bud-1", input, brokenPlan, violations, TODAY).violatedRules.length
    ).toBeGreaterThan(0);
    expect(
      explainPlanItem(
        "bud-2",
        { ...input, budget: 0 },
        {
          ...brokenPlan,
          budget: [
            { id: "bud-1", category: "Venue", allocated: -5000, rationale: "Neg" },
            { id: "bud-2", category: "Contingency Reserve", allocated: 120000, rationale: "Huge" },
          ],
        },
        [],
        TODAY
      ).itemType
    ).toBe("budget");
    expect(
      explainPlanItem("sch-a", input, brokenPlan, violations, TODAY).violatedRules.length
    ).toBeGreaterThan(0);
    expect(
      explainPlanItem("chk-a", input, brokenPlan, violations, TODAY).violatedRules.length
    ).toBeGreaterThan(0);
    expect(
      explainPlanItem("chk-b", input, brokenPlan, violations, TODAY).violatedRules.length
    ).toBeGreaterThan(0);

    const chkDag = validateChecklistDag(brokenPlan.checklist);
    expect(chkDag.valid).toBe(false);

    const scenarios = runWhatIfScenarios(input, plan, taskGraph, TODAY);
    expect(scenarios.some((s) => s.status !== "resilient")).toBe(true);
    const objScenarios = runWhatIfScenarios({ input, plan, taskGraph, today: TODAY });
    expect(objScenarios.length).toBeGreaterThan(0);

    // Same-day event + large INR formatting in explainPlanItem (>= 1,00,000)
    const sameDayInput = {
      eventType: "Corporate Summit",
      eventDate: TODAY,
      budget: 500000,
      guestCount: 250,
      venueType: "indoor" as const,
      notes: "2 hour keynote",
    };
    const sameDay = generateFallbackPlan(sameDayInput, TODAY);
    const largeExplained = explainPlanItem(
      mustGet(sameDay.plan.budget[0], "sameDay budget 0").id,
      sameDayInput,
      sameDay.plan,
      [],
      TODAY
    );
    expect(largeExplained.satisfiedRules.length).toBeGreaterThan(0);

    // Single-object verifyPlan overload + duplicate startTime & invalid time in scheduleExplain
    const sameStartPlan = {
      ...plan,
      schedule: [
        {
          id: "sch-1",
          startTime: "10:00",
          endTime: "10:30",
          title: "B1",
          owner: "O1",
          location: "L1",
          category: "setup" as const,
          note: "",
        },
        {
          id: "sch-2",
          startTime: "10:00",
          endTime: "11:00",
          title: "B2",
          owner: "O2",
          location: "L2",
          category: "session" as const,
          note: "",
        },
        {
          id: "sch-bad",
          startTime: "99:99",
          endTime: "12:00",
          title: "Bad",
          owner: "O3",
          location: "L3",
          category: "break" as const,
          note: "",
        },
      ],
    };
    const objViols = verifyPlan({ input, plan: sameStartPlan, taskGraph, today: TODAY });
    expect(explainPlanItem("sch-bad", input, sameStartPlan, objViols, TODAY).itemType).toBe(
      "schedule"
    );
    expect(explainPlanItem("sch-1", input, sameStartPlan, objViols, TODAY).itemType).toBe(
      "schedule"
    );

    expect(escapeIcsText("a;b,c\\d\r\ne\u0001")).toBe("a\\;b\\,c\\\\d\\ne");
    const okMd = exportToMarkdown({
      input,
      archetype: "fest",
      today: TODAY,
      mode: "trio",
      taskGraph,
      plan,
      violations: [],
      unresolved: [],
      roundTraces: [],
      converged: true,
      totalDurationMs: 5,
    });
    expect(okMd).toContain("Converged (0 blocking violations)");
  });
});
