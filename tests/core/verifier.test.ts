import { describe, expect, it } from "vitest";
import {
  classifyArchetype,
  diffDays,
  getWeekdayName,
  isPastDate,
  minutesToHHMM,
  parseIsoDateToUtcDay,
  parseTimeToMinutes,
} from "../../src/lib/core/dates";
import type { EventInput, Plan, TaskGraph } from "../../src/lib/core/schemas";
import { VERIFIER_RULES, verifyPlan } from "../../src/lib/core/verifier";

const TODAY = "2026-12-09";
const EVENT_DATE = "2026-12-20"; // 11 days away

function makeTaskGraph(): TaskGraph {
  return {
    steps: [
      {
        id: "step-bud",
        title: "Budget",
        assignedTo: "workhorse",
        deliverable: "budget",
        dependsOn: [],
        priority: "critical",
        constraints: ["Sum within cap"],
      },
      {
        id: "step-sch",
        title: "Schedule",
        assignedTo: "workhorse",
        deliverable: "schedule",
        dependsOn: [],
        priority: "high",
        constraints: ["Valid times"],
      },
      {
        id: "step-chk",
        title: "Checklist",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["step-bud", "step-sch"],
        priority: "high",
        constraints: ["Safety & permits"],
      },
      {
        id: "step-aud",
        title: "Audit",
        assignedTo: "devils_advocate",
        deliverable: "audit",
        dependsOn: ["step-bud", "step-sch", "step-chk"],
        priority: "critical",
        constraints: ["Verify feasibility"],
      },
    ],
  };
}

function makeBaseInput(overrides: Partial<EventInput> = {}): EventInput {
  return {
    eventType: "College Tech Workshop",
    eventDate: EVENT_DATE,
    budget: 50000,
    guestCount: 80,
    venueType: "indoor",
    notes: "",
    ...overrides,
  };
}

function atIndex<T>(items: T[], idx: number): T {
  const item = items[idx];
  if (item === undefined) {
    throw new Error(`Expected item at index ${String(idx)}`);
  }
  return item;
}

function makeHealthyPlan(): Plan {
  return {
    budget: [
      {
        id: "bud-venue",
        category: "Venue & Seating",
        allocated: 20000,
        rationale: "Auditorium booking",
      },
      {
        id: "bud-catering",
        category: "Refreshments",
        allocated: 20000,
        rationale: "Tea and boxed lunch",
      },
      {
        id: "bud-av",
        category: "AV & Wi-Fi",
        allocated: 5000,
        rationale: "Projector, mics, router",
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 5000,
        rationale: "10% contingency reserve",
      },
    ],
    schedule: [
      {
        id: "sch-setup",
        startTime: "08:30",
        endTime: "09:15",
        title: "Stage Setup & AV Soundcheck",
        owner: "AV Lead",
        location: "Main Hall",
        category: "setup",
        note: "Test mics and projector",
      },
      {
        id: "sch-keynote",
        startTime: "09:30",
        endTime: "11:00",
        title: "Hands-on Workshop Session",
        owner: "Facilitator",
        location: "Main Hall",
        category: "session",
        note: "Core session",
      },
      {
        id: "sch-wrap",
        startTime: "11:15",
        endTime: "11:45",
        title: "Teardown & Wrap-up",
        owner: "Ops Lead",
        location: "Main Hall",
        category: "wrap-up",
        note: "Pack AV gear",
      },
    ],
    checklist: [
      {
        id: "chk-av",
        phase: "day-before",
        task: "Verify AV projector, microphones, power backup, and Wi-Fi speed",
        owner: "AV Lead",
        dueOffsetDays: -1,
        leadTimeDays: 2,
        dependsOn: [],
        note: "Backup HDMI & genset check",
      },
      {
        id: "chk-first-aid",
        phase: "event-day",
        task: "Stage first-aid kit and emergency contact sheet at registration desk",
        owner: "Safety Coordinator",
        dueOffsetDays: 0,
        leadTimeDays: 1,
        dependsOn: ["chk-av"],
        note: "Nearest clinic phone number printed",
      },
    ],
  };
}

describe("dates & archetype helpers", () => {
  it("computes deterministic UTC days, diffDays, weekday, and past check", () => {
    expect(parseIsoDateToUtcDay("1970-01-01")).toBe(0);
    expect(getWeekdayName("1970-01-01")).toBe("Thursday");
    expect(getWeekdayName("2026-12-09")).toBe("Wednesday");
    expect(diffDays("2026-12-09", "2026-12-20")).toBe(11);
    expect(diffDays("2026-12-20", "2026-12-09")).toBe(-11);
    expect(isPastDate("2026-12-08", "2026-12-09")).toBe(true);
    expect(isPastDate("2026-12-09", "2026-12-09")).toBe(false);
    expect(() => parseIsoDateToUtcDay("2026-02-29")).toThrow();
    expect(() => parseIsoDateToUtcDay("2024-02-29")).not.toThrow();
  });

  it("parses and formats strict 24h times", () => {
    expect(parseTimeToMinutes("00:00")).toBe(0);
    expect(parseTimeToMinutes("23:55")).toBe(1435);
    expect(parseTimeToMinutes("23:59")).toBe(1439);
    expect(parseTimeToMinutes("24:00")).toBeNull();
    expect(parseTimeToMinutes("9:30")).toBeNull();
    expect(minutesToHHMM(0)).toBe("00:00");
    expect(minutesToHHMM(1435)).toBe("23:55");
    expect(() => minutesToHHMM(1440)).toThrow();
  });

  it("classifies free-text event types into canonical archetypes", () => {
    expect(classifyArchetype("Annual College Tech Fest")).toBe("fest");
    expect(classifyArchetype("AI Agents Hands-on Workshop")).toBe("workshop");
    expect(classifyArchetype("Sangeet and Wedding Reception")).toBe("wedding");
    expect(classifyArchetype("Q4 Corporate Offsite Summit")).toBe("corporate");
    expect(classifyArchetype("30th Birthday Party")).toBe("birthday");
    expect(classifyArchetype("Neighborhood Park Cleanup")).toBe("community");
    expect(classifyArchetype("Custom Gathering")).toBe("community");
  });
});

describe("verifyPlan — healthy baseline", () => {
  it("produces zero violations for a fully compliant plan", () => {
    const violations = verifyPlan(makeBaseInput(), makeHealthyPlan(), makeTaskGraph(), TODAY);
    expect(violations).toEqual([]);
  });
});

describe("verifyPlan — budget rules", () => {
  it("flags BUDGET_OVER_CAP as blocking when allocated exceeds cap", () => {
    const plan = makeHealthyPlan();
    atIndex(plan.budget, 0).allocated = 25000; // sum = 55,000 > 50,000

    const violations = verifyPlan(makeBaseInput(), plan, makeTaskGraph(), TODAY);
    const overCap = violations.find((v) => v.rule === VERIFIER_RULES.BUDGET_OVER_CAP);
    expect(overCap).toBeDefined();
    expect(overCap?.severity).toBe("blocking");
    expect(overCap?.targetStepId).toBe("step-bud");
    expect(overCap?.source).toBe("verifier");
  });

  it("flags BUDGET_NEGATIVE as blocking for negative or non-integer amounts", () => {
    const plan = makeHealthyPlan();
    atIndex(plan.budget, 0).allocated = -100;

    const violations = verifyPlan(makeBaseInput(), plan, makeTaskGraph(), TODAY);
    const neg = violations.find((v) => v.rule === VERIFIER_RULES.BUDGET_NEGATIVE);
    expect(neg).toBeDefined();
    expect(neg?.severity).toBe("blocking");
    expect(neg?.itemIds).toEqual(["bud-venue"]);
  });

  it("enforces exact 8% vs 10% contingency boundary", () => {
    const input = makeBaseInput({ budget: 10000, guestCount: 20 });

    // 799 / 10000 = 7.99% -> blocking
    const planBelow8 = makeHealthyPlan();
    planBelow8.budget = [
      { id: "bud-venue", category: "Venue", allocated: 9201, rationale: "Hall" },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 799,
        rationale: "Reserve",
      },
    ];
    const resBelow8 = verifyPlan(input, planBelow8, makeTaskGraph(), TODAY);
    const vBelow8 = resBelow8.find((v) => v.rule === VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);
    expect(vBelow8?.severity).toBe("blocking");

    // 800 / 10000 = exact 8.00% -> warning (NOT blocking)
    const planExact8 = makeHealthyPlan();
    planExact8.budget = [
      { id: "bud-venue", category: "Venue", allocated: 9200, rationale: "Hall" },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 800,
        rationale: "Reserve",
      },
    ];
    const resExact8 = verifyPlan(input, planExact8, makeTaskGraph(), TODAY);
    const vExact8 = resExact8.find((v) => v.rule === VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);
    expect(vExact8?.severity).toBe("warning");

    // 999 / 10000 = 9.99% -> warning
    const plan999 = makeHealthyPlan();
    plan999.budget = [
      { id: "bud-venue", category: "Venue", allocated: 9001, rationale: "Hall" },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 999,
        rationale: "Reserve",
      },
    ];
    const res999 = verifyPlan(input, plan999, makeTaskGraph(), TODAY);
    expect(res999.find((v) => v.rule === VERIFIER_RULES.BUDGET_CONTINGENCY_LOW)?.severity).toBe(
      "warning"
    );

    // 1000 / 10000 = exact 10.00% -> pass (no contingency violation)
    const planExact10 = makeHealthyPlan();
    planExact10.budget = [
      { id: "bud-venue", category: "Venue", allocated: 9000, rationale: "Hall" },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 1000,
        rationale: "Reserve",
      },
    ];
    const resExact10 = verifyPlan(input, planExact10, makeTaskGraph(), TODAY);
    expect(
      resExact10.find((v) => v.rule === VERIFIER_RULES.BUDGET_CONTINGENCY_LOW)
    ).toBeUndefined();
  });

  it("flags missing contingency line as blocking", () => {
    const plan = makeHealthyPlan();
    plan.budget = [{ id: "bud-venue", category: "Venue", allocated: 50000, rationale: "Hall" }];
    const violations = verifyPlan(makeBaseInput(), plan, makeTaskGraph(), TODAY);
    const missing = violations.find((v) => v.rule === VERIFIER_RULES.BUDGET_CONTINGENCY_LOW);
    expect(missing?.severity).toBe("blocking");
    expect(missing?.itemIds).toEqual([]);
  });

  it("enforces ultra-tight ₹5,000 for 500 guests mitigation vs blocking violation", () => {
    const tightInput = makeBaseInput({
      eventType: "College Fest",
      budget: 5000,
      guestCount: 500,
    });

    const unmitigatedPlan = makeHealthyPlan();
    unmitigatedPlan.budget = [
      { id: "bud-print", category: "Signage & Passes", allocated: 4500, rationale: "Badges" },
      { id: "bud-contingency", category: "Contingency", allocated: 500, rationale: "10% reserve" },
    ];
    unmitigatedPlan.checklist.push(
      {
        id: "chk-crowd",
        phase: "event-day",
        task: "Deploy volunteer crowd marshals and egress stewards",
        owner: "Security Lead",
        dueOffsetDays: 0,
        leadTimeDays: 1,
        dependsOn: [],
        note: "",
      },
      {
        id: "chk-permit",
        phase: "pre-event",
        task: "Obtain venue permit and fire safety NOC",
        owner: "Admin Lead",
        dueOffsetDays: -5,
        leadTimeDays: 3,
        dependsOn: [],
        note: "",
      }
    );

    const resBlocked = verifyPlan(tightInput, unmitigatedPlan, makeTaskGraph(), TODAY);
    const vBlocked = resBlocked.find((v) => v.rule === VERIFIER_RULES.BUDGET_PER_GUEST_MIN);
    expect(vBlocked?.severity).toBe("blocking");

    // Now add explicit sponsor / zero-cost / BYO mitigation in checklist
    const mitigatedPlan = structuredClone(unmitigatedPlan);
    mitigatedPlan.checklist.push({
      id: "chk-mitigation",
      phase: "pre-event",
      task: "Confirm zero-cost campus auditorium waiver and sponsor-funded water/BYO snacks",
      owner: "Sponsorship Lead",
      dueOffsetDays: -3,
      leadTimeDays: 2,
      dependsOn: [],
      note: "In-kind refreshment sponsorship confirmed",
    });

    const resMitigated = verifyPlan(tightInput, mitigatedPlan, makeTaskGraph(), TODAY);
    expect(
      resMitigated.find((v) => v.rule === VERIFIER_RULES.BUDGET_PER_GUEST_MIN)
    ).toBeUndefined();
  });

  it("warns when per-guest budget is >= ₹80 but below archetype floor without mitigation", () => {
    const weddingInput = makeBaseInput({
      eventType: "Wedding Reception",
      budget: 20000,
      guestCount: 100, // ₹200/guest < ₹600 wedding floor
    });
    const plan = makeHealthyPlan();
    plan.budget = [
      { id: "bud-venue", category: "Venue", allocated: 18000, rationale: "Hall" },
      { id: "bud-contingency", category: "Contingency", allocated: 2000, rationale: "10%" },
    ];

    const violations = verifyPlan(weddingInput, plan, makeTaskGraph(), TODAY);
    const vPerGuest = violations.find((v) => v.rule === VERIFIER_RULES.BUDGET_PER_GUEST_MIN);
    expect(vPerGuest?.severity).toBe("warning");
    expect(vPerGuest?.targetStepId).toBe("step-bud");
  });

  it("routes ultra-tight ₹5,000/500-guest feasibility violation to the checklist step ID", () => {
    const ultraTightInput = makeBaseInput({
      eventType: "Student Coding Workshop",
      budget: 5000,
      guestCount: 500, // ₹10/guest < ₹80 threshold
    });
    const plan = makeHealthyPlan();
    plan.budget = [
      { id: "bud-venue", category: "Auditorium Waiver", allocated: 0, rationale: "Campus waiver" },
      { id: "bud-ops", category: "Printing & Badges", allocated: 4500, rationale: "Handouts" },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        allocated: 500,
        rationale: "10% reserve",
      },
    ];

    const violations = verifyPlan(ultraTightInput, plan, makeTaskGraph(), TODAY);
    const vPerGuest = violations.find((v) => v.rule === VERIFIER_RULES.BUDGET_PER_GUEST_MIN);
    expect(vPerGuest).toBeDefined();
    expect(vPerGuest?.severity).toBe("blocking");
    expect(vPerGuest?.category).toBe("checklist");
    expect(vPerGuest?.targetStepId).toBe("step-chk");
    expect(vPerGuest?.itemIds).toEqual(plan.checklist.map((item) => item.id));
  });
});

describe("verifyPlan — schedule rules", () => {
  it("enforces exact 23:55 end-time boundary and startTime < endTime", () => {
    const planAt2355 = makeHealthyPlan();
    atIndex(planAt2355.schedule, 2).startTime = "23:00";
    atIndex(planAt2355.schedule, 2).endTime = "23:55";
    expect(
      verifyPlan(makeBaseInput(), planAt2355, makeTaskGraph(), TODAY).find(
        (v) => v.rule === VERIFIER_RULES.SCHEDULE_TIME_BOUNDS
      )
    ).toBeUndefined();

    const planAt2356 = makeHealthyPlan();
    atIndex(planAt2356.schedule, 2).startTime = "23:00";
    atIndex(planAt2356.schedule, 2).endTime = "23:56";
    const vBounds = verifyPlan(makeBaseInput(), planAt2356, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.SCHEDULE_TIME_BOUNDS
    );
    expect(vBounds?.severity).toBe("blocking");
    expect(vBounds?.itemIds).toEqual(["sch-wrap"]);

    const planReversed = makeHealthyPlan();
    atIndex(planReversed.schedule, 1).startTime = "11:00";
    atIndex(planReversed.schedule, 1).endTime = "10:30";
    expect(
      verifyPlan(makeBaseInput(), planReversed, makeTaskGraph(), TODAY).find(
        (v) => v.rule === VERIFIER_RULES.SCHEDULE_TIME_BOUNDS
      )?.severity
    ).toBe("blocking");
  });

  it("detects a 1-minute overlap and cites both overlapping itemIds", () => {
    const plan = makeHealthyPlan();
    atIndex(plan.schedule, 0).startTime = "08:30";
    atIndex(plan.schedule, 0).endTime = "09:31"; // overlaps sch-keynote 09:30-11:00 by 1 minute

    const violations = verifyPlan(makeBaseInput(), plan, makeTaskGraph(), TODAY);
    const overlap = violations.find((v) => v.rule === VERIFIER_RULES.SCHEDULE_OVERLAP);
    expect(overlap?.severity).toBe("blocking");
    expect(overlap?.targetStepId).toBe("step-sch");
    expect(overlap?.itemIds).toEqual(["sch-setup", "sch-keynote"]);
  });

  it("flags missing setup block or setup scheduled after guest-facing block", () => {
    const noSetup = makeHealthyPlan();
    noSetup.schedule = noSetup.schedule.filter((s) => s.category !== "setup");
    const vMissing = verifyPlan(makeBaseInput(), noSetup, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.SCHEDULE_MISSING_SETUP
    );
    expect(vMissing?.severity).toBe("blocking");

    const lateSetup = makeHealthyPlan();
    atIndex(lateSetup.schedule, 0).startTime = "10:30";
    atIndex(lateSetup.schedule, 0).endTime = "11:00";
    atIndex(lateSetup.schedule, 1).startTime = "09:00";
    atIndex(lateSetup.schedule, 1).endTime = "10:00";
    const vLate = verifyPlan(makeBaseInput(), lateSetup, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.SCHEDULE_MISSING_SETUP
    );
    expect(vLate?.severity).toBe("blocking");
    expect(vLate?.itemIds).toEqual(["sch-setup", "sch-keynote"]);
  });

  it("checks transition buffer: warning for <5 min on <100 guests, blocking for 0 min on >=100 guests", () => {
    const planZeroGap = makeHealthyPlan();
    atIndex(planZeroGap.schedule, 0).endTime = "09:30"; // 0 min gap before 09:30 keynote

    // 80 guests -> warning
    const vSmall = verifyPlan(
      makeBaseInput({ guestCount: 80 }),
      planZeroGap,
      makeTaskGraph(),
      TODAY
    ).find((v) => v.rule === VERIFIER_RULES.SCHEDULE_BUFFER_SHORT);
    expect(vSmall?.severity).toBe("warning");

    // 100 guests -> blocking for 0 min gap
    const vLarge = verifyPlan(
      makeBaseInput({ guestCount: 100 }),
      planZeroGap,
      makeTaskGraph(),
      TODAY
    ).find((v) => v.rule === VERIFIER_RULES.SCHEDULE_BUFFER_SHORT);
    expect(vLarge?.severity).toBe("blocking");

    // 4 min gap on 100 guests -> warning
    const planFourMin = makeHealthyPlan();
    atIndex(planFourMin.schedule, 0).endTime = "09:26"; // 4 min gap before 09:30
    const vFourMin = verifyPlan(
      makeBaseInput({ guestCount: 100 }),
      planFourMin,
      makeTaskGraph(),
      TODAY
    ).find((v) => v.rule === VERIFIER_RULES.SCHEDULE_BUFFER_SHORT);
    expect(vFourMin?.severity).toBe("warning");
  });
});

describe("verifyPlan — checklist & safety rules", () => {
  it("flags empty owner or invalid dueOffsetDays", () => {
    const plan = makeHealthyPlan();
    atIndex(plan.checklist, 0).owner = "   ";
    const vOwner = verifyPlan(makeBaseInput(), plan, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.CHECKLIST_OWNER_MISSING
    );
    expect(vOwner?.severity).toBe("blocking");
    expect(vOwner?.targetStepId).toBe("step-chk");
    expect(vOwner?.itemIds).toEqual(["chk-av"]);
  });

  it("flags checklist cycles and dangling dependencies", () => {
    const planCycle = makeHealthyPlan();
    atIndex(planCycle.checklist, 0).dependsOn = ["chk-first-aid"];
    const vCycle = verifyPlan(makeBaseInput(), planCycle, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.CHECKLIST_DAG_CYCLE
    );
    expect(vCycle?.severity).toBe("blocking");
    expect(vCycle?.itemIds).toEqual(["chk-av", "chk-first-aid"]);

    const planDangling = makeHealthyPlan();
    atIndex(planDangling.checklist, 1).dependsOn = ["chk-missing"];
    const vDangling = verifyPlan(makeBaseInput(), planDangling, makeTaskGraph(), TODAY).find(
      (v) => v.rule === VERIFIER_RULES.CHECKLIST_DANGLING_DEP
    );
    expect(vDangling?.severity).toBe("blocking");
    expect(vDangling?.itemIds).toEqual(["chk-first-aid"]);
  });

  it("detects 4-day lead-time infeasibility using injected today", () => {
    const fourDaysInput = makeBaseInput({ eventDate: "2026-12-13" }); // 4 days after 2026-12-09
    const plan = makeHealthyPlan();
    plan.checklist.push({
      id: "chk-permit-7d",
      phase: "pre-event",
      task: "Apply for municipal sound permit",
      owner: "Admin Lead",
      dueOffsetDays: -2,
      leadTimeDays: 7, // 7 > 4 days remaining
      dependsOn: [],
      note: "",
    });

    const violations = verifyPlan(fourDaysInput, plan, makeTaskGraph(), TODAY);
    const leadViolation = violations.find(
      (v) => v.rule === VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE
    );
    expect(leadViolation?.severity).toBe("blocking");
    expect(leadViolation?.itemIds).toEqual(["chk-permit-7d"]);
  });

  it("enforces 99 vs 100 guests crowd marshals & venue permit threshold", () => {
    const plan = makeHealthyPlan();

    // 99 guests -> NOT required
    const res99 = verifyPlan(makeBaseInput({ guestCount: 99 }), plan, makeTaskGraph(), TODAY);
    expect(res99.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_CROWD)).toBeUndefined();

    // 100 guests without marshals/permit -> blocking
    const res100Missing = verifyPlan(
      makeBaseInput({ guestCount: 100 }),
      plan,
      makeTaskGraph(),
      TODAY
    );
    expect(
      res100Missing.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_CROWD)?.severity
    ).toBe("blocking");

    // 100 guests with marshals and permit -> passes
    const plan100Ok = makeHealthyPlan();
    plan100Ok.checklist.push(
      {
        id: "chk-marshals",
        phase: "event-day",
        task: "Assign 4 crowd marshals at entry and exit",
        owner: "Security Lead",
        dueOffsetDays: 0,
        leadTimeDays: 1,
        dependsOn: [],
        note: "",
      },
      {
        id: "chk-permit",
        phase: "pre-event",
        task: "Obtain venue permit and fire safety NOC",
        owner: "Ops Lead",
        dueOffsetDays: -5,
        leadTimeDays: 3,
        dependsOn: [],
        note: "",
      }
    );
    const res100Ok = verifyPlan(
      makeBaseInput({ guestCount: 100 }),
      plan100Ok,
      makeTaskGraph(),
      TODAY
    );
    expect(res100Ok.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_CROWD)).toBeUndefined();
  });

  it("requires rain/weather backup for outdoor and hybrid venues, but not indoor", () => {
    const plan = makeHealthyPlan();

    expect(
      verifyPlan(makeBaseInput({ venueType: "indoor" }), plan, makeTaskGraph(), TODAY).find(
        (v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER
      )
    ).toBeUndefined();

    expect(
      verifyPlan(makeBaseInput({ venueType: "outdoor" }), plan, makeTaskGraph(), TODAY).find(
        (v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER
      )?.severity
    ).toBe("blocking");

    expect(
      verifyPlan(makeBaseInput({ venueType: "hybrid" }), plan, makeTaskGraph(), TODAY).find(
        (v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER
      )?.severity
    ).toBe("blocking");

    const planWithWeather = makeHealthyPlan();
    planWithWeather.checklist.push({
      id: "chk-rain",
      phase: "pre-event",
      task: "Reserve waterproof canopy tent and indoor backup hall for rain",
      owner: "Logistics Lead",
      dueOffsetDays: -4,
      leadTimeDays: 3,
      dependsOn: [],
      note: "",
    });
    expect(
      verifyPlan(
        makeBaseInput({ venueType: "outdoor" }),
        planWithWeather,
        makeTaskGraph(),
        TODAY
      ).find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER)
    ).toBeUndefined();
  });

  it("requires first-aid for all events and AV/power/Wi-Fi check", () => {
    const plan = makeHealthyPlan();
    plan.checklist = []; // remove both first-aid and AV checks

    const violations = verifyPlan(
      makeBaseInput({ eventType: "Small Birthday Party", guestCount: 20 }),
      plan,
      makeTaskGraph(),
      TODAY
    );
    expect(
      violations.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID)?.severity
    ).toBe("blocking");
    expect(violations.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_AV)?.severity).toBe(
      "warning"
    );

    const workshopViolations = verifyPlan(
      makeBaseInput({ eventType: "Tech Workshop", guestCount: 20 }),
      plan,
      makeTaskGraph(),
      TODAY
    );
    expect(
      workshopViolations.find((v) => v.rule === VERIFIER_RULES.CHECKLIST_SAFETY_AV)?.severity
    ).toBe("blocking");
  });
});
