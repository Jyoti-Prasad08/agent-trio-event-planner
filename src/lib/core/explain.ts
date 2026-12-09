import { validateChecklistDag } from "./dag";
import { classifyArchetype, diffDays, parseTimeToMinutes } from "./dates";
import type {
  Archetype,
  BudgetItem,
  ChecklistItem,
  EventInput,
  Plan,
  ScheduleItem,
  Severity,
  Violation,
  ViolationSource,
} from "./schemas";
import { VERIFIER_RULES } from "./verifier";

export type ItemType = "schedule" | "budget" | "checklist";

export interface ViolatedRuleSummary {
  rule: string;
  severity: Severity;
  message: string;
  suggestedFix: string;
  source: ViolationSource;
}

export interface SatisfiedRuleSummary {
  rule: string;
  reason: string;
}

export interface ItemExplanation {
  itemId: string;
  itemType: ItemType;
  title: string;
  violatedRules: ViolatedRuleSummary[];
  satisfiedRules: SatisfiedRuleSummary[];
}

const MAX_SCHEDULE_MINUTES = 23 * 60 + 55;
const MIN_BUFFER_MINUTES = 5;
const LARGE_EVENT_GUEST_THRESHOLD = 100;
const ULTRA_TIGHT_PER_GUEST_INR = 80;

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

function formatInr(amount: number): string {
  const isNegative = amount < 0;
  const rounded = Math.trunc(Math.abs(amount));
  const digits = String(rounded);
  if (digits.length <= 3) {
    return isNegative ? `-${digits}` : digits;
  }
  const lastThree = digits.slice(-3);
  const rest = digits.slice(0, -3);
  const groupedRest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${isNegative ? "-" : ""}${groupedRest},${lastThree}`;
}

function explainBudgetItem(
  item: BudgetItem,
  input: EventInput,
  plan: Plan,
  itemViolatedRules: ReadonlySet<string>,
  planViolatedRules: ReadonlySet<string>
): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];
  const totalAllocated = plan.budget.reduce(
    (sum, b) => sum + (Number.isFinite(b.allocated) ? b.allocated : 0),
    0
  );
  const contingencyItems = plan.budget.filter(
    (b) => CONTINGENCY_REGEX.test(b.category) || CONTINGENCY_REGEX.test(b.id)
  );
  const contingencyTotal = contingencyItems.reduce(
    (sum, b) => sum + (Number.isFinite(b.allocated) ? Math.max(0, b.allocated) : 0),
    0
  );
  const contingencyPct =
    input.budget > 0 ? ((contingencyTotal / input.budget) * 100).toFixed(1) : "0.0";
  const hasHealthyContingency =
    contingencyItems.length > 0 && contingencyTotal * 100 >= input.budget * 10;

  if (
    !itemViolatedRules.has(VERIFIER_RULES.BUDGET_NEGATIVE) &&
    Number.isInteger(item.allocated) &&
    item.allocated >= 0
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_NEGATIVE,
      reason: `Non-negative integer allocation of ₹${formatInr(item.allocated)}`,
    });
  }

  if (
    !itemViolatedRules.has(VERIFIER_RULES.BUDGET_OVER_CAP) &&
    !planViolatedRules.has(VERIFIER_RULES.BUDGET_OVER_CAP) &&
    totalAllocated <= input.budget
  ) {
    const reserveDetail = hasHealthyContingency
      ? ` (${contingencyPct}% contingency reserve >= 10% target)`
      : "";
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_OVER_CAP,
      reason: `Within ₹${formatInr(input.budget)} cap (total allocated ₹${formatInr(totalAllocated)})${reserveDetail}`,
    });
  }

  const isContingencyItem =
    CONTINGENCY_REGEX.test(item.category) || CONTINGENCY_REGEX.test(item.id);
  if (
    isContingencyItem &&
    !itemViolatedRules.has(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW) &&
    !planViolatedRules.has(VERIFIER_RULES.BUDGET_CONTINGENCY_LOW) &&
    hasHealthyContingency
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.BUDGET_CONTINGENCY_LOW,
      reason: `Contingency reserve ₹${formatInr(contingencyTotal)} is ${contingencyPct}% of ₹${formatInr(input.budget)} cap (>= 10% target)`,
    });
  }

  const perGuest = input.budget / input.guestCount;
  const archetype = classifyArchetype(input.eventType);
  const archetypeFloor = ARCHETYPE_PER_GUEST_MIN_INR[archetype];
  const hasZeroCostMitigation = plan.checklist.some((chk) =>
    ZERO_COST_MITIGATION_REGEX.test(`${chk.task} ${chk.note}`)
  );

  if (
    !itemViolatedRules.has(VERIFIER_RULES.BUDGET_PER_GUEST_MIN) &&
    !planViolatedRules.has(VERIFIER_RULES.BUDGET_PER_GUEST_MIN)
  ) {
    if (perGuest >= archetypeFloor) {
      satisfied.push({
        rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
        reason: `Per-guest budget ₹${perGuest.toFixed(2)}/guest meets ${archetype} floor (₹${formatInr(archetypeFloor)}/guest)`,
      });
    } else if (
      hasZeroCostMitigation ||
      perGuest >= ULTRA_TIGHT_PER_GUEST_INR
    ) {
      if (hasZeroCostMitigation) {
        satisfied.push({
          rule: VERIFIER_RULES.BUDGET_PER_GUEST_MIN,
          reason: `Per-guest budget ₹${perGuest.toFixed(2)}/guest is supported by zero-cost/in-kind/sponsor/BYO checklist mitigation`,
        });
      }
    }
  }

  return satisfied;
}

function explainScheduleItem(
  item: ScheduleItem,
  plan: Plan,
  itemViolatedRules: ReadonlySet<string>,
  planViolatedRules: ReadonlySet<string>
): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];

  const startMins = parseTimeToMinutes(item.startTime);
  const endMins = parseTimeToMinutes(item.endTime);
  const isValidBounds =
    startMins !== null &&
    endMins !== null &&
    startMins >= 0 &&
    endMins <= MAX_SCHEDULE_MINUTES &&
    startMins < endMins;

  if (
    !itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_TIME_BOUNDS) &&
    isValidBounds
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.SCHEDULE_TIME_BOUNDS,
      reason: `Valid 24-hour slot ${item.startTime}–${item.endTime} (${endMins - startMins} min) within 00:00–23:55 bounds`,
    });
  }

  interface ParsedBlock {
    item: ScheduleItem;
    startMins: number;
    endMins: number;
  }

  const parsedBlocks: ParsedBlock[] = [];
  for (const sch of plan.schedule) {
    const s = parseTimeToMinutes(sch.startTime);
    const e = parseTimeToMinutes(sch.endTime);
    if (
      s !== null &&
      e !== null &&
      s >= 0 &&
      e <= MAX_SCHEDULE_MINUTES &&
      s < e
    ) {
      parsedBlocks.push({ item: sch, startMins: s, endMins: e });
    }
  }

  const sortedBlocks = [...parsedBlocks].sort((a, b) => {
    if (a.startMins !== b.startMins) {
      return a.startMins - b.startMins;
    }
    if (a.endMins !== b.endMins) {
      return a.endMins - b.endMins;
    }
    return a.item.id.localeCompare(b.item.id);
  });

  const blockIndex = sortedBlocks.findIndex((b) => b.item.id === item.id);
  const currentBlock = blockIndex >= 0 ? sortedBlocks[blockIndex] : undefined;

  if (currentBlock !== undefined && isValidBounds) {
    const hasOverlap = sortedBlocks.some(
      (other) =>
        other.item.id !== item.id &&
        other.startMins < currentBlock.endMins &&
        currentBlock.startMins < other.endMins
    );

    const prevBlock = blockIndex > 0 ? sortedBlocks[blockIndex - 1] : undefined;
    const nextBlock =
      blockIndex < sortedBlocks.length - 1
        ? sortedBlocks[blockIndex + 1]
        : undefined;

    if (
      !itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_OVERLAP) &&
      !hasOverlap
    ) {
      const gapDesc =
        nextBlock !== undefined
          ? `; ${nextBlock.startMins - currentBlock.endMins}-minute buffer before next block`
          : " (final block in schedule)";
      satisfied.push({
        rule: VERIFIER_RULES.SCHEDULE_OVERLAP,
        reason: `No time overlap${gapDesc}`,
      });
    }

    const prevGap =
      prevBlock !== undefined
        ? currentBlock.startMins - prevBlock.endMins
        : null;
    const nextGap =
      nextBlock !== undefined
        ? nextBlock.startMins - currentBlock.endMins
        : null;
    const buffersOk =
      !hasOverlap &&
      (prevGap === null || prevGap >= MIN_BUFFER_MINUTES) &&
      (nextGap === null || nextGap >= MIN_BUFFER_MINUTES);

    if (
      !itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_BUFFER_SHORT) &&
      buffersOk
    ) {
      let bufferReason = "Single block in schedule; no transition buffer conflicts";
      if (prevGap !== null && nextGap !== null) {
        bufferReason = `${prevGap}-minute buffer after previous block and ${nextGap}-minute buffer before next block (>= ${MIN_BUFFER_MINUTES} min minimum)`;
      } else if (nextGap !== null) {
        bufferReason = `${nextGap}-minute buffer before next block "${nextBlock?.item.title ?? ""}" (>= ${MIN_BUFFER_MINUTES} min minimum)`;
      } else if (prevGap !== null) {
        bufferReason = `${prevGap}-minute buffer after previous block "${prevBlock?.item.title ?? ""}" (>= ${MIN_BUFFER_MINUTES} min minimum)`;
      }
      satisfied.push({
        rule: VERIFIER_RULES.SCHEDULE_BUFFER_SHORT,
        reason: bufferReason,
      });
    }
  }

  const setupBlocks = sortedBlocks.filter((b) => b.item.category === "setup");
  const guestFacingBlocks = sortedBlocks.filter(
    (b) => b.item.category !== "setup" && b.item.category !== "wrap-up"
  );
  const earliestSetup = setupBlocks[0];
  const earliestGuest = guestFacingBlocks[0];
  const setupOrderValid =
    earliestSetup !== undefined &&
    (earliestGuest === undefined ||
      earliestSetup.startMins < earliestGuest.startMins);

  if (
    !itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_MISSING_SETUP) &&
    !planViolatedRules.has(VERIFIER_RULES.SCHEDULE_MISSING_SETUP) &&
    setupOrderValid
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.SCHEDULE_MISSING_SETUP,
      reason:
        item.category === "setup"
          ? `Pre-event setup block completes prior to guest-facing sessions (${item.startTime}–${item.endTime})`
          : `Preceded by pre-event setup block "${earliestSetup.item.title}" (${earliestSetup.item.startTime}–${earliestSetup.item.endTime})`,
    });
  }

  return satisfied;
}

function explainChecklistItem(
  item: ChecklistItem,
  input: EventInput,
  plan: Plan,
  today: string,
  itemViolatedRules: ReadonlySet<string>,
  planViolatedRules: ReadonlySet<string>
): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];

  if (
    !itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_OWNER_MISSING) &&
    item.owner.trim().length > 0 &&
    Number.isInteger(item.dueOffsetDays) &&
    item.dueOffsetDays <= 14
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_OWNER_MISSING,
      reason: `Assigned to owner "${item.owner}" with dueOffsetDays=${item.dueOffsetDays} (<= 14)`,
    });
  }

  const knownIds = new Set(plan.checklist.map((c) => c.id));
  const missingDeps = item.dependsOn.filter((dep) => !knownIds.has(dep));
  if (
    !itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_DANGLING_DEP) &&
    missingDeps.length === 0
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_DANGLING_DEP,
      reason:
        item.dependsOn.length === 0
          ? "No prerequisite dependencies (root checklist task)"
          : `All ${item.dependsOn.length} prerequisite dependency ID(s) exist (${item.dependsOn.join(", ")})`,
    });
  }

  const dagResult = validateChecklistDag(plan.checklist);
  if (
    !itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_DAG_CYCLE) &&
    !dagResult.cycleItemIds.includes(item.id)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_DAG_CYCLE,
      reason: "Task is acyclic within the checklist dependency DAG",
    });
  }

  const daysUntilEvent = diffDays(today, input.eventDate);
  const isPreEventTask =
    item.dueOffsetDays < 0 ||
    item.phase === "pre-event" ||
    item.phase === "day-before";
  const leadTimeOk =
    Number.isFinite(item.leadTimeDays) && item.leadTimeDays <= daysUntilEvent;
  const dueOffsetOk =
    !isPreEventTask ||
    (Number.isInteger(item.dueOffsetDays) &&
      Math.abs(item.dueOffsetDays) <= daysUntilEvent);

  if (
    !itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE) &&
    leadTimeOk &&
    dueOffsetOk
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE,
      reason: `Lead time ${item.leadTimeDays}d fits within ${daysUntilEvent} days remaining before ${input.eventDate}`,
    });
  }

  const text = `${item.task} ${item.note}`;

  if (
    input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD &&
    !planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_CROWD) &&
    (CROWD_MARSHAL_REGEX.test(text) || VENUE_PERMIT_REGEX.test(text))
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_CROWD,
      reason: `Supports >= 100 guest safety compliance (${input.guestCount} guests)`,
    });
  }

  if (
    (input.venueType === "outdoor" || input.venueType === "hybrid") &&
    !planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER) &&
    WEATHER_BACKUP_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER,
      reason: `Covers rain/weather backup readiness for ${input.venueType} venue`,
    });
  }

  if (
    !planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID) &&
    FIRST_AID_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID,
      reason: "Provides mandatory first-aid kit and emergency contact readiness",
    });
  }

  if (
    !planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_AV) &&
    AV_READINESS_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_AV,
      reason: "Verifies AV equipment, power/generator backup, and connectivity readiness",
    });
  }

  return satisfied;
}

/**
 * Produces item-level rule provenance (violated rules + concrete computed satisfied rules)
 * for any schedule, budget, or checklist item in a Plan.
 */
export function explainPlanItem(
  itemId: string,
  input: EventInput,
  plan: Plan,
  violations: Violation[],
  today: string
): ItemExplanation {
  const itemViolations = violations.filter((v) => v.itemIds.includes(itemId));
  const violatedRules: ViolatedRuleSummary[] = itemViolations.map((v) => ({
    rule: v.rule,
    severity: v.severity,
    message: v.message,
    suggestedFix: v.suggestedFix,
    source: v.source,
  }));

  const itemViolatedRuleSet = new Set(itemViolations.map((v) => v.rule));
  const planViolatedRuleSet = new Set(violations.map((v) => v.rule));

  const scheduleItem = plan.schedule.find((s) => s.id === itemId);
  if (scheduleItem !== undefined) {
    return {
      itemId,
      itemType: "schedule",
      title: scheduleItem.title,
      violatedRules,
      satisfiedRules: explainScheduleItem(
        scheduleItem,
        plan,
        itemViolatedRuleSet,
        planViolatedRuleSet
      ),
    };
  }

  const budgetItem = plan.budget.find((b) => b.id === itemId);
  if (budgetItem !== undefined) {
    return {
      itemId,
      itemType: "budget",
      title: budgetItem.category,
      violatedRules,
      satisfiedRules: explainBudgetItem(
        budgetItem,
        input,
        plan,
        itemViolatedRuleSet,
        planViolatedRuleSet
      ),
    };
  }

  const checklistItem = plan.checklist.find((c) => c.id === itemId);
  if (checklistItem !== undefined) {
    return {
      itemId,
      itemType: "checklist",
      title: checklistItem.task,
      violatedRules,
      satisfiedRules: explainChecklistItem(
        checklistItem,
        input,
        plan,
        today,
        itemViolatedRuleSet,
        planViolatedRuleSet
      ),
    };
  }

  throw new Error(
    `Plan item "${itemId}" not found in schedule, budget, or checklist.`
  );
}
