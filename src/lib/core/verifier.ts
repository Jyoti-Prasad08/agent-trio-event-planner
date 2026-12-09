import { validateChecklistDag } from "./dag";
import { classifyArchetype, diffDays, parseTimeToMinutes } from "./dates";
import type {
  Archetype,
  Deliverable,
  EventInput,
  Plan,
  ScheduleItem,
  Severity,
  TaskGraph,
  Violation,
} from "./schemas";

export const VERIFIER_RULES = {
  BUDGET_OVER_CAP: "BUDGET_OVER_CAP",
  BUDGET_NEGATIVE: "BUDGET_NEGATIVE",
  BUDGET_CONTINGENCY_LOW: "BUDGET_CONTINGENCY_LOW",
  BUDGET_PER_GUEST_MIN: "BUDGET_PER_GUEST_MIN",
  SCHEDULE_TIME_BOUNDS: "SCHEDULE_TIME_BOUNDS",
  SCHEDULE_OVERLAP: "SCHEDULE_OVERLAP",
  SCHEDULE_MISSING_SETUP: "SCHEDULE_MISSING_SETUP",
  SCHEDULE_BUFFER_SHORT: "SCHEDULE_BUFFER_SHORT",
  CHECKLIST_OWNER_MISSING: "CHECKLIST_OWNER_MISSING",
  CHECKLIST_DAG_CYCLE: "CHECKLIST_DAG_CYCLE",
  CHECKLIST_DANGLING_DEP: "CHECKLIST_DANGLING_DEP",
  CHECKLIST_LEAD_TIME_INFEASIBLE: "CHECKLIST_LEAD_TIME_INFEASIBLE",
  CHECKLIST_SAFETY_CROWD: "CHECKLIST_SAFETY_CROWD",
  CHECKLIST_SAFETY_WEATHER: "CHECKLIST_SAFETY_WEATHER",
  CHECKLIST_SAFETY_FIRST_AID: "CHECKLIST_SAFETY_FIRST_AID",
  CHECKLIST_SAFETY_AV: "CHECKLIST_SAFETY_AV",
} as const;

export type VerifierRuleId = (typeof VERIFIER_RULES)[keyof typeof VERIFIER_RULES];

const MAX_SCHEDULE_MINUTES = 23 * 60 + 55; // 23:55
const MIN_BUFFER_MINUTES = 5;
const ULTRA_TIGHT_PER_GUEST_INR = 80;
const LARGE_EVENT_GUEST_THRESHOLD = 100;

const ARCHETYPE_PER_GUEST_MIN_INR: Readonly<Record<Archetype, number>> = {
  community: 80,
  fest: 120,
  workshop: 150,
  birthday: 250,
  corporate: 400,
  wedding: 600,
};

const CONTINGENCY_REGEX = /contingency|reserve|buffer/i;
const ZERO_COST_MITIGATION_REGEX =
  /\b(zero[\s-]*cost|in[\s-]*kind|sponsor|sponsors|sponsorship|sponsored|byo|bring[\s-]*your[\s-]*own|potluck|donat(?:e|ed|ion|ions)|free\s*venue|waived|campus[\s-]*provided|no[\s-]*cost)\b/i;
const CROWD_MARSHAL_REGEX =
  /\b(crowd|marshal|marshals|steward|stewards|security|usher|ushers|egress|crowd[\s-]*control|bouncer)\b/i;
const VENUE_PERMIT_REGEX =
  /\b(permit|permits|noc|clearance|clearances|license|licenses|licence|licences|venue\s*approval|municipal|fire\s*safety\s*noc|authority\s*approval)\b/i;
const WEATHER_BACKUP_REGEX =
  /\b(rain|weather|tent|tents|canopy|canopies|marquee|tarpaulin|indoor\s*backup|covered\s*backup|contingency\s*hall|shelter|monsoon|waterproof)\b/i;
const FIRST_AID_REGEX =
  /\b(first[\s-]*aid|medical|medic|medics|emergency\s*contact|emergency\s*contacts|ambulance|paramedic|doctor|nurse|aed|hospital|trauma\s*kit|safety\s*kit)\b/i;
const AV_READINESS_REGEX =
  /\b(av|a\/v|audio[\s/-]*visual|sound[\s-]*check|mic|microphone|microphones|speaker|speakers|projector|screen|power|generator|genset|backup\s*power|wi-?fi|internet|ethernet|network)\b/i;

function resolveTargetStepId(taskGraph: TaskGraph, deliverable: Deliverable): string {
  const step = taskGraph.steps.find((s) => s.deliverable === deliverable);
  return step?.id ?? `step-${deliverable}`;
}

interface ParsedScheduleBlock {
  item: ScheduleItem;
  startMins: number;
  endMins: number;
}

/**
 * Deterministically verifies an event plan against budget, schedule, checklist,
 * lead-time, and scale/venue safety invariants. Acts as the sole source of truth.
 */
export function verifyPlan(
  input: EventInput,
  plan: Plan,
  taskGraph: TaskGraph,
  today: string
): Violation[] {
  const violations: Violation[] = [];
  let seq = 0;

  const pushViolation = (params: {
    severity: Severity;
    rule: VerifierRuleId;
    category: string;
    targetStepId: string;
    itemIds: string[];
    message: string;
    suggestedFix: string;
  }): void => {
    seq += 1;
    violations.push({
      id: `viol-${params.rule.toLowerCase()}-${seq}`,
      severity: params.severity,
      rule: params.rule,
      category: params.category,
      targetStepId: params.targetStepId,
      itemIds: params.itemIds,
      message: params.message,
      suggestedFix: params.suggestedFix,
      source: "verifier",
    });
  };

  const budgetStepId = resolveTargetStepId(taskGraph, "budget");
  const scheduleStepId = resolveTargetStepId(taskGraph, "schedule");
  const checklistStepId = resolveTargetStepId(taskGraph, "checklist");
  const archetype = classifyArchetype(input.eventType);

  // ---------------------------------------------------------------------------
  // 1. Budget Rules
  // ---------------------------------------------------------------------------
  const invalidBudgetItems = plan.budget.filter(
    (item) => !Number.isInteger(item.allocated) || item.allocated < 0
  );
  if (invalidBudgetItems.length > 0) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.BUDGET_NEGATIVE,
      category: "budget",
      targetStepId: budgetStepId,
      itemIds: invalidBudgetItems.map((item) => item.id),
      message: `Budget contains ${invalidBudgetItems.length} line item(s) with negative or non-integer INR amounts.`,
      suggestedFix: "Ensure every budget line item has a non-negative integer INR allocation.",
    });
  }

  const totalAllocated = plan.budget.reduce(
    (sum, item) => sum + (Number.isFinite(item.allocated) ? item.allocated : 0),
    0
  );
  if (totalAllocated > input.budget) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.BUDGET_OVER_CAP,
      category: "budget",
      targetStepId: budgetStepId,
      itemIds: plan.budget.map((item) => item.id),
      message: `Total allocated budget (INR ${totalAllocated}) exceeds cap (INR ${input.budget}) by INR ${totalAllocated - input.budget}.`,
      suggestedFix: `Rebalance line items so the total equals or is under INR ${input.budget}.`,
    });
  }

  const contingencyItems = plan.budget.filter(
    (item) => CONTINGENCY_REGEX.test(item.category) || CONTINGENCY_REGEX.test(item.id)
  );
  if (contingencyItems.length === 0) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
      category: "budget",
      targetStepId: budgetStepId,
      itemIds: [],
      message: "Missing dedicated contingency reserve line item in budget.",
      suggestedFix: `Add a contingency reserve line item with at least 10% of budget (INR ${Math.ceil(input.budget * 0.1 - 1e-9)}).`,
    });
  } else {
    const contingencyTotal = contingencyItems.reduce(
      (sum, item) =>
        sum + (Number.isFinite(item.allocated) ? Math.max(0, item.allocated) : 0),
      0
    );
    const contingencyPctDisplay =
      input.budget > 0 ? ((contingencyTotal / input.budget) * 100).toFixed(2) : "0.00";

    if (contingencyTotal * 100 < input.budget * 8) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
        category: "budget",
        targetStepId: budgetStepId,
        itemIds: contingencyItems.map((item) => item.id),
        message: `Contingency reserve is ${contingencyPctDisplay}% (INR ${contingencyTotal}), below the mandatory 8% minimum.`,
        suggestedFix: `Increase contingency reserve to at least 10% (INR ${Math.ceil(input.budget * 0.1 - 1e-9)}).`,
      });
    } else if (contingencyTotal * 100 < input.budget * 10) {
      pushViolation({
        severity: "warning",
        rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
        category: "budget",
        targetStepId: budgetStepId,
        itemIds: contingencyItems.map((item) => item.id),
        message: `Contingency reserve is ${contingencyPctDisplay}% (INR ${contingencyTotal}), between 8% and the recommended 10% target.`,
        suggestedFix: `Raise contingency reserve to at least 10% (INR ${Math.ceil(input.budget * 0.1 - 1e-9)}) if possible.`,
      });
    }
  }

  const perGuestCap = input.budget / input.guestCount;
  const hasZeroCostMitigation = plan.checklist.some((item) =>
    ZERO_COST_MITIGATION_REGEX.test(`${item.task} ${item.note}`)
  );
  const archetypeFloor = ARCHETYPE_PER_GUEST_MIN_INR[archetype];

  if (perGuestCap < ULTRA_TIGHT_PER_GUEST_INR) {
    if (!hasZeroCostMitigation) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
        category: "budget",
        targetStepId: budgetStepId,
        itemIds: plan.budget.map((item) => item.id),
        message: `Per-guest budget is INR ${perGuestCap.toFixed(2)}/guest (below INR ${ULTRA_TIGHT_PER_GUEST_INR}/guest) with no zero-cost, in-kind, sponsor, or BYO mitigation in the checklist.`,
        suggestedFix:
          "Add explicit zero-cost venue, sponsor, in-kind donation, or BYO refreshment mitigation tasks to the checklist instead of assuming commercial catering.",
      });
    }
  } else if (perGuestCap < archetypeFloor && !hasZeroCostMitigation) {
    pushViolation({
      severity: "warning",
      rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
      category: "budget",
      targetStepId: budgetStepId,
      itemIds: plan.budget.map((item) => item.id),
      message: `Per-guest budget (INR ${perGuestCap.toFixed(2)}/guest) is below typical ${archetype} floor (INR ${archetypeFloor}/guest).`,
      suggestedFix: `Consider documenting sponsor, in-kind, or cost-sharing mitigations in the checklist for this ${archetype} budget.`,
    });
  }

  // ---------------------------------------------------------------------------
  // 2. Schedule Rules
  // ---------------------------------------------------------------------------
  const validBlocks: ParsedScheduleBlock[] = [];

  for (const item of plan.schedule) {
    const startMins = parseTimeToMinutes(item.startTime);
    const endMins = parseTimeToMinutes(item.endTime);

    if (
      startMins === null ||
      endMins === null ||
      startMins < 0 ||
      endMins > MAX_SCHEDULE_MINUTES ||
      startMins >= endMins
    ) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.SCHEDULE_TIME_BOUNDS,
        category: "schedule",
        targetStepId: scheduleStepId,
        itemIds: [item.id],
        message: `Schedule block "${item.title}" (${item.startTime}–${item.endTime}) violates 00:00–23:55 bounds or has startTime >= endTime.`,
        suggestedFix:
          "Adjust startTime and endTime to valid 24-hour HH:MM values within 00:00..23:55 with startTime < endTime.",
      });
      continue;
    }

    validBlocks.push({ item, startMins, endMins });
  }

  const sortedBlocks = [...validBlocks].sort((a, b) => {
    if (a.startMins !== b.startMins) {
      return a.startMins - b.startMins;
    }
    if (a.endMins !== b.endMins) {
      return a.endMins - b.endMins;
    }
    return a.item.id.localeCompare(b.item.id);
  });

  // Interval overlap detection
  for (let i = 0; i < sortedBlocks.length; i += 1) {
    const current = sortedBlocks[i];
    if (current === undefined) {
      continue;
    }
    for (let j = i + 1; j < sortedBlocks.length; j += 1) {
      const next = sortedBlocks[j];
      if (next === undefined) {
        continue;
      }
      if (next.startMins < current.endMins) {
        pushViolation({
          severity: "blocking",
          rule: VERIFIER_RULES.SCHEDULE_OVERLAP,
          category: "schedule",
          targetStepId: scheduleStepId,
          itemIds: [current.item.id, next.item.id],
          message: `Schedule overlap between "${current.item.title}" (${current.item.startTime}–${current.item.endTime}) and "${next.item.title}" (${next.item.startTime}–${next.item.endTime}).`,
          suggestedFix: "Shift one of the blocks so intervals do not overlap.",
        });
      } else {
        break;
      }
    }
  }

  // Mandatory pre-event setup/AV block before first guest-facing block
  const hasAnySetupBlock = plan.schedule.some((item) => item.category === "setup");
  if (!hasAnySetupBlock) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.SCHEDULE_MISSING_SETUP,
      category: "schedule",
      targetStepId: scheduleStepId,
      itemIds: [],
      message: 'Schedule is missing a mandatory pre-event "setup" block before guest arrival.',
      suggestedFix:
        'Add a "setup" category block (e.g. venue staging & AV soundcheck) prior to the first guest-facing session.',
    });
  } else {
    const setupBlocks = sortedBlocks.filter((b) => b.item.category === "setup");
    const guestFacingBlocks = sortedBlocks.filter(
      (b) => b.item.category !== "setup" && b.item.category !== "wrap-up"
    );
    const earliestSetup = setupBlocks[0];
    const earliestGuest = guestFacingBlocks[0];
    if (
      earliestSetup !== undefined &&
      earliestGuest !== undefined &&
      earliestSetup.startMins >= earliestGuest.startMins
    ) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.SCHEDULE_MISSING_SETUP,
        category: "schedule",
        targetStepId: scheduleStepId,
        itemIds: [earliestSetup.item.id, earliestGuest.item.id],
        message: `Setup block "${earliestSetup.item.title}" (${earliestSetup.item.startTime}) must occur before the first guest-facing block "${earliestGuest.item.title}" (${earliestGuest.item.startTime}).`,
        suggestedFix: "Move the setup/AV block earlier so it completes before guests arrive.",
      });
    }
  }

  // Minimum transition buffer between adjacent non-overlapping blocks
  for (let i = 0; i < sortedBlocks.length - 1; i += 1) {
    const prev = sortedBlocks[i];
    const next = sortedBlocks[i + 1];
    if (prev === undefined || next === undefined) {
      continue;
    }
    if (next.startMins < prev.endMins) {
      continue; // Already reported as overlap
    }
    const gapMins = next.startMins - prev.endMins;
    if (gapMins < MIN_BUFFER_MINUTES) {
      const severity: Severity =
        gapMins === 0 && input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD
          ? "blocking"
          : "warning";
      pushViolation({
        severity,
        rule: VERIFIER_RULES.SCHEDULE_BUFFER_SHORT,
        category: "schedule",
        targetStepId: scheduleStepId,
        itemIds: [prev.item.id, next.item.id],
        message: `Transition buffer between "${prev.item.title}" (${prev.item.endTime}) and "${next.item.title}" (${next.item.startTime}) is ${gapMins} min (minimum ${MIN_BUFFER_MINUTES} min recommended).`,
        suggestedFix: `Insert at least a ${MIN_BUFFER_MINUTES}-minute transition buffer between adjacent blocks.`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Checklist Structural & Lead-Time Rules
  // ---------------------------------------------------------------------------
  for (const item of plan.checklist) {
    const missingOwner = item.owner.trim().length === 0;
    const invalidDueOffset =
      !Number.isInteger(item.dueOffsetDays) || item.dueOffsetDays > 14;

    if (missingOwner || invalidDueOffset) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.CHECKLIST_OWNER_MISSING,
        category: "checklist",
        targetStepId: checklistStepId,
        itemIds: [item.id],
        message: `Checklist task "${item.task}" has ${missingOwner ? "an empty owner role" : "an invalid dueOffsetDays (" + item.dueOffsetDays + ")"}.`,
        suggestedFix:
          "Assign a clear owner role and an integer dueOffsetDays <= 14.",
      });
    }
  }

  const checklistDag = validateChecklistDag(plan.checklist);
  if (checklistDag.missingRefErrors.length > 0) {
    const affectedIds = Array.from(
      new Set(checklistDag.missingRefErrors.map((err) => err.itemId))
    );
    const details = checklistDag.missingRefErrors
      .map((err) => `${err.itemId}->${err.missingId}`)
      .join(", ");
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_DANGLING_DEP,
      category: "checklist",
      targetStepId: checklistStepId,
      itemIds: affectedIds,
      message: `Checklist contains dangling dependsOn references: ${details}.`,
      suggestedFix: "Remove or replace nonexistent task IDs in dependsOn.",
    });
  }

  if (checklistDag.cycleItemIds.length > 0) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_DAG_CYCLE,
      category: "checklist",
      targetStepId: checklistStepId,
      itemIds: checklistDag.cycleItemIds,
      message: `Checklist dependency cycle detected involving tasks: ${checklistDag.cycleItemIds.join(", ")}.`,
      suggestedFix: "Break cyclic dependsOn edges so checklist tasks form a valid DAG.",
    });
  }

  const daysUntilEvent = diffDays(today, input.eventDate);
  for (const item of plan.checklist) {
    const isPreEventTask =
      item.dueOffsetDays < 0 ||
      item.phase === "pre-event" ||
      item.phase === "day-before";
    const leadTimeExceedsWindow =
      Number.isFinite(item.leadTimeDays) && item.leadTimeDays > daysUntilEvent;
    const dueOffsetAlreadyPassed =
      isPreEventTask &&
      Number.isInteger(item.dueOffsetDays) &&
      Math.abs(item.dueOffsetDays) > daysUntilEvent;

    if (leadTimeExceedsWindow || dueOffsetAlreadyPassed) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE,
        category: "checklist",
        targetStepId: checklistStepId,
        itemIds: [item.id],
        message: `Task "${item.task}" requires ${item.leadTimeDays}d lead time (dueOffsetDays=${item.dueOffsetDays}), which is infeasible with ${daysUntilEvent} day(s) until ${input.eventDate} from ${today}.`,
        suggestedFix:
          daysUntilEvent < 0
            ? "Event date is in the past; select a valid upcoming event date."
            : `Compress leadTimeDays/dueOffsetDays within the ${daysUntilEvent}-day horizon or switch to an expedited contingency path.`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Checklist Safety Coverage Rules
  // ---------------------------------------------------------------------------
  const checklistTextMatches = (pattern: RegExp): boolean =>
    plan.checklist.some((item) => pattern.test(`${item.task} ${item.note}`));

  if (input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD) {
    const hasCrowdMarshals = checklistTextMatches(CROWD_MARSHAL_REGEX);
    const hasVenuePermit = checklistTextMatches(VENUE_PERMIT_REGEX);
    if (!hasCrowdMarshals || !hasVenuePermit) {
      const missingParts: string[] = [];
      if (!hasCrowdMarshals) {
        missingParts.push("crowd marshals / security stewards");
      }
      if (!hasVenuePermit) {
        missingParts.push("venue permit / NOC clearance");
      }
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.CHECKLIST_SAFETY_CROWD,
        category: "safety",
        targetStepId: checklistStepId,
        itemIds: [],
        message: `Large event (${input.guestCount} guests >= 100) is missing required safety tasks: ${missingParts.join(" and ")}.`,
        suggestedFix:
          "Add dedicated checklist tasks for crowd marshals/egress control and venue permit/NOC clearance.",
      });
    }
  }

  if (input.venueType === "outdoor" || input.venueType === "hybrid") {
    if (!checklistTextMatches(WEATHER_BACKUP_REGEX)) {
      pushViolation({
        severity: "blocking",
        rule: VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER,
        category: "safety",
        targetStepId: checklistStepId,
        itemIds: [],
        message: `Venue type "${input.venueType}" requires a rain/weather contingency backup plan in the checklist.`,
        suggestedFix:
          "Add a checklist task for waterproof tent/canopy setup or indoor backup hall transition.",
      });
    }
  }

  if (!checklistTextMatches(FIRST_AID_REGEX)) {
    pushViolation({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID,
      category: "safety",
      targetStepId: checklistStepId,
      itemIds: [],
      message: "Checklist is missing mandatory first-aid kit and emergency contact readiness.",
      suggestedFix:
        "Add a checklist task assigning an owner for first-aid kit staging and emergency contact sheet.",
    });
  }

  if (!checklistTextMatches(AV_READINESS_REGEX)) {
    const isAvCritical =
      input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD ||
      archetype === "fest" ||
      archetype === "workshop" ||
      archetype === "corporate";
    pushViolation({
      severity: isAvCritical ? "blocking" : "warning",
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_AV,
      category: "safety",
      targetStepId: checklistStepId,
      itemIds: [],
      message: "Checklist is missing an AV, power backup, or Wi-Fi readiness check.",
      suggestedFix:
        "Add a checklist task to verify AV equipment, power/generator backup, and Wi-Fi connectivity.",
    });
  }

  return violations;
}
