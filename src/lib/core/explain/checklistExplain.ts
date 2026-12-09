import { validateChecklistDag } from "../dag";
import { diffDays } from "../dates";
import {
  AV_CHECK_REGEX,
  CROWD_SAFETY_REGEX,
  FIRST_AID_REGEX,
  LARGE_EVENT_GUEST_THRESHOLD,
  MAX_CHECKLIST_DUE_OFFSET_DAYS,
  VERIFIER_RULES,
  WEATHER_BACKUP_REGEX,
} from "../rulesCatalog";
import type { ChecklistItem } from "../schemas";
import type { ExplainContext, SatisfiedRuleSummary } from "./types";

function addOwnerSatisfied(
  item: ChecklistItem,
  ctx: ExplainContext,
  satisfied: SatisfiedRuleSummary[]
): void {
  const validOwner = item.owner.trim().length > 0;
  const validOffset =
    Number.isInteger(item.dueOffsetDays) && item.dueOffsetDays <= MAX_CHECKLIST_DUE_OFFSET_DAYS;

  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_OWNER_MISSING) &&
    validOwner &&
    validOffset
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_OWNER_MISSING,
      reason: `Assigned to owner "${item.owner}" with dueOffsetDays=${String(item.dueOffsetDays)} (<= ${String(MAX_CHECKLIST_DUE_OFFSET_DAYS)})`,
    });
  }
}

function addDagSatisfied(
  item: ChecklistItem,
  ctx: ExplainContext,
  satisfied: SatisfiedRuleSummary[]
): void {
  const knownIds = new Set(ctx.plan.checklist.map((c) => c.id));
  const missingDeps = item.dependsOn.filter((dep) => !knownIds.has(dep));
  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_DANGLING_DEP) &&
    missingDeps.length === 0
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_DANGLING_DEP,
      reason:
        item.dependsOn.length === 0
          ? "No prerequisite dependencies (root checklist task)"
          : `All ${String(item.dependsOn.length)} prerequisite dependency ID(s) exist (${item.dependsOn.join(", ")})`,
    });
  }

  const dagResult = validateChecklistDag(ctx.plan.checklist);
  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_DAG_CYCLE) &&
    !dagResult.cycleItemIds.includes(item.id)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_DAG_CYCLE,
      reason: "Task is acyclic within the checklist dependency DAG",
    });
  }
}

function isChecklistLeadTimeOk(item: ChecklistItem, daysUntil: number): boolean {
  const isPreEvent =
    item.dueOffsetDays < 0 || item.phase === "pre-event" || item.phase === "day-before";
  const leadTimeOk = Number.isFinite(item.leadTimeDays) && item.leadTimeDays <= daysUntil;
  const dueOffsetOk =
    !isPreEvent ||
    (Number.isInteger(item.dueOffsetDays) && Math.abs(item.dueOffsetDays) <= daysUntil);
  return leadTimeOk && dueOffsetOk;
}

function addLeadTimeSatisfied(
  item: ChecklistItem,
  ctx: ExplainContext,
  satisfied: SatisfiedRuleSummary[]
): void {
  const daysUntil = diffDays(ctx.today, ctx.input.eventDate);
  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE) &&
    isChecklistLeadTimeOk(item, daysUntil)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE,
      reason: `Lead time ${String(item.leadTimeDays)}d fits within ${String(daysUntil)} days remaining before ${ctx.input.eventDate}`,
    });
  }
}

function addCrowdAndWeatherSatisfied(
  text: string,
  ctx: ExplainContext,
  satisfied: SatisfiedRuleSummary[]
): void {
  if (
    ctx.input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD &&
    !ctx.planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_CROWD) &&
    CROWD_SAFETY_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_CROWD,
      reason: `Supports >= ${String(LARGE_EVENT_GUEST_THRESHOLD)} guest safety compliance (${String(ctx.input.guestCount)} guests)`,
    });
  }

  const isOutdoorOrHybrid = ctx.input.venueType === "outdoor" || ctx.input.venueType === "hybrid";
  if (
    isOutdoorOrHybrid &&
    !ctx.planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER) &&
    WEATHER_BACKUP_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER,
      reason: `Covers rain/weather backup readiness for ${ctx.input.venueType} venue`,
    });
  }
}

function addMedicalAndAvSatisfied(
  text: string,
  ctx: ExplainContext,
  satisfied: SatisfiedRuleSummary[]
): void {
  if (
    !ctx.planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID) &&
    FIRST_AID_REGEX.test(text)
  ) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID,
      reason: "Provides mandatory first-aid kit and emergency contact readiness",
    });
  }

  if (!ctx.planViolatedRules.has(VERIFIER_RULES.CHECKLIST_SAFETY_AV) && AV_CHECK_REGEX.test(text)) {
    satisfied.push({
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_AV,
      reason: "Verifies AV equipment, power/generator backup, and connectivity readiness",
    });
  }
}

/**
 * Computes satisfied verifier rules for a single checklist task.
 */
export function explainChecklistItem(
  item: ChecklistItem,
  ctx: ExplainContext
): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];
  const text = `${item.task} ${item.note}`;
  addOwnerSatisfied(item, ctx, satisfied);
  addDagSatisfied(item, ctx, satisfied);
  addLeadTimeSatisfied(item, ctx, satisfied);
  addCrowdAndWeatherSatisfied(text, ctx, satisfied);
  addMedicalAndAvSatisfied(text, ctx, satisfied);
  return satisfied;
}
