import { validateChecklistDag } from "../dag";
import { diffDays } from "../dates";
import {
  AV_CHECK_REGEX,
  AV_CRITICAL_ARCHETYPES,
  CROWD_MARSHAL_REGEX,
  FIRST_AID_REGEX,
  LARGE_EVENT_GUEST_THRESHOLD,
  MAX_CHECKLIST_DUE_OFFSET_DAYS,
  VENUE_PERMIT_REGEX,
  VERIFIER_RULES,
  WEATHER_BACKUP_REGEX,
} from "../rulesCatalog";
import type { ChecklistItem } from "../schemas";
import { type VerifierContext, resolveTargetStepId } from "./types";

function checkOwnersAndOffsets(ctx: VerifierContext, stepId: string): void {
  for (const item of ctx.plan.checklist) {
    const missingOwner = item.owner.trim().length === 0;
    const invalidDueOffset =
      !Number.isInteger(item.dueOffsetDays) || item.dueOffsetDays > MAX_CHECKLIST_DUE_OFFSET_DAYS;
    if (!missingOwner && !invalidDueOffset) {
      continue;
    }
    const issueText = missingOwner
      ? "an empty owner role"
      : `an invalid dueOffsetDays (${String(item.dueOffsetDays)})`;
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_OWNER_MISSING,
      category: "checklist",
      targetStepId: stepId,
      itemIds: [item.id],
      message: `Checklist task "${item.task}" has ${issueText}.`,
      suggestedFix: `Assign a clear owner role and an integer dueOffsetDays <= ${String(MAX_CHECKLIST_DUE_OFFSET_DAYS)}.`,
    });
  }
}

function checkDagStructure(ctx: VerifierContext, stepId: string): void {
  const dag = validateChecklistDag(ctx.plan.checklist);
  if (dag.missingRefErrors.length > 0) {
    const affectedIds = Array.from(new Set(dag.missingRefErrors.map((e) => e.itemId)));
    const details = dag.missingRefErrors.map((e) => `${e.itemId}->${e.missingId}`).join(", ");
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_DANGLING_DEP,
      category: "checklist",
      targetStepId: stepId,
      itemIds: affectedIds,
      message: `Checklist contains dangling dependsOn references: ${details}.`,
      suggestedFix: "Remove or replace nonexistent task IDs in dependsOn.",
    });
  }
  if (dag.cycleItemIds.length > 0) {
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_DAG_CYCLE,
      category: "checklist",
      targetStepId: stepId,
      itemIds: dag.cycleItemIds,
      message: `Checklist dependency cycle detected involving tasks: ${dag.cycleItemIds.join(", ")}.`,
      suggestedFix: "Break cyclic dependsOn edges so checklist tasks form a valid DAG.",
    });
  }
}

function isTimingInfeasible(item: ChecklistItem, daysUntil: number): boolean {
  const isPreEvent =
    item.dueOffsetDays < 0 || item.phase === "pre-event" || item.phase === "day-before";
  const leadExceeds = Number.isFinite(item.leadTimeDays) && item.leadTimeDays > daysUntil;
  const duePassed =
    isPreEvent && Number.isInteger(item.dueOffsetDays) && Math.abs(item.dueOffsetDays) > daysUntil;
  return leadExceeds || duePassed;
}

function checkLeadTimes(ctx: VerifierContext, stepId: string): void {
  const daysUntil = diffDays(ctx.today, ctx.input.eventDate);
  for (const item of ctx.plan.checklist) {
    if (!isTimingInfeasible(item, daysUntil)) {
      continue;
    }
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_LEAD_TIME_INFEASIBLE,
      category: "checklist",
      targetStepId: stepId,
      itemIds: [item.id],
      message: `Task "${item.task}" requires ${String(item.leadTimeDays)}d lead time (dueOffsetDays=${String(item.dueOffsetDays)}), which is infeasible with ${String(daysUntil)} day(s) until ${ctx.input.eventDate} from ${ctx.today}.`,
      suggestedFix:
        daysUntil < 0
          ? "Event date is in the past; select a valid upcoming event date."
          : `Compress leadTimeDays/dueOffsetDays within the ${String(daysUntil)}-day horizon or switch to an expedited contingency path.`,
    });
  }
}

function checklistMatches(ctx: VerifierContext, pattern: RegExp): boolean {
  return ctx.plan.checklist.some((item) => pattern.test(`${item.task} ${item.note}`));
}

function checkCrowdSafety(ctx: VerifierContext, stepId: string): void {
  if (ctx.input.guestCount < LARGE_EVENT_GUEST_THRESHOLD) {
    return;
  }
  const hasMarshals = checklistMatches(ctx, CROWD_MARSHAL_REGEX);
  const hasPermit = checklistMatches(ctx, VENUE_PERMIT_REGEX);
  if (hasMarshals && hasPermit) {
    return;
  }
  const missingParts = [
    ...(!hasMarshals ? ["crowd marshals / security stewards"] : []),
    ...(!hasPermit ? ["venue permit / NOC clearance"] : []),
  ];
  ctx.push({
    severity: "blocking",
    rule: VERIFIER_RULES.CHECKLIST_SAFETY_CROWD,
    category: "safety",
    targetStepId: stepId,
    itemIds: [],
    message: `Large event (${String(ctx.input.guestCount)} guests >= ${String(LARGE_EVENT_GUEST_THRESHOLD)}) is missing required safety tasks: ${missingParts.join(" and ")}.`,
    suggestedFix:
      "Add dedicated checklist tasks for crowd marshals/egress control and venue permit/NOC clearance.",
  });
}

function checkWeatherAndFirstAid(ctx: VerifierContext, stepId: string): void {
  const needsWeather = ctx.input.venueType === "outdoor" || ctx.input.venueType === "hybrid";
  if (needsWeather && !checklistMatches(ctx, WEATHER_BACKUP_REGEX)) {
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_WEATHER,
      category: "safety",
      targetStepId: stepId,
      itemIds: [],
      message: `Venue type "${ctx.input.venueType}" requires a rain/weather contingency backup plan in the checklist.`,
      suggestedFix:
        "Add a checklist task for waterproof tent/canopy setup or indoor backup hall transition.",
    });
  }
  if (!checklistMatches(ctx, FIRST_AID_REGEX)) {
    ctx.push({
      severity: "blocking",
      rule: VERIFIER_RULES.CHECKLIST_SAFETY_FIRST_AID,
      category: "safety",
      targetStepId: stepId,
      itemIds: [],
      message: "Checklist is missing mandatory first-aid kit and emergency contact readiness.",
      suggestedFix:
        "Add a checklist task assigning an owner for first-aid kit staging and emergency contact sheet.",
    });
  }
}

function checkAvSafety(ctx: VerifierContext, stepId: string): void {
  if (checklistMatches(ctx, AV_CHECK_REGEX)) {
    return;
  }
  const isAvCritical =
    ctx.input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD ||
    AV_CRITICAL_ARCHETYPES.has(ctx.archetype);
  ctx.push({
    severity: isAvCritical ? "blocking" : "warning",
    rule: VERIFIER_RULES.CHECKLIST_SAFETY_AV,
    category: "safety",
    targetStepId: stepId,
    itemIds: [],
    message: "Checklist is missing an AV, power backup, or Wi-Fi readiness check.",
    suggestedFix:
      "Add a checklist task to verify AV equipment, power/generator backup, and Wi-Fi connectivity.",
  });
}

/**
 * Verifies checklist structural integrity, DAG acyclicity, lead-time feasibility,
 * and scale/venue safety rules.
 */
export function verifyChecklistRules(ctx: VerifierContext): void {
  const stepId = resolveTargetStepId(ctx.taskGraph, "checklist");
  checkOwnersAndOffsets(ctx, stepId);
  checkDagStructure(ctx, stepId);
  checkLeadTimes(ctx, stepId);
  checkCrowdSafety(ctx, stepId);
  checkWeatherAndFirstAid(ctx, stepId);
  checkAvSafety(ctx, stepId);
}
