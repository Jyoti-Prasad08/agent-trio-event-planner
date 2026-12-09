import { parseTimeToMinutes } from "../dates";
import {
  LARGE_EVENT_GUEST_THRESHOLD,
  MAX_SCHEDULE_MINUTES,
  MIN_BUFFER_MINUTES,
  MIN_SCHEDULE_MINUTES,
  SCHEDULE_MAX_TIME_LABEL,
  SCHEDULE_MIN_TIME_LABEL,
  VERIFIER_RULES,
} from "../rulesCatalog";
import type { ScheduleItem, Severity } from "../schemas";
import { type VerifierContext, resolveTargetStepId } from "./types";

interface ParsedScheduleBlock {
  item: ScheduleItem;
  startMins: number;
  endMins: number;
}

function isBlockWithinBounds(startMins: number | null, endMins: number | null): boolean {
  return (
    startMins !== null &&
    endMins !== null &&
    startMins >= MIN_SCHEDULE_MINUTES &&
    endMins <= MAX_SCHEDULE_MINUTES &&
    startMins < endMins
  );
}

function compareParsedBlocks(a: ParsedScheduleBlock, b: ParsedScheduleBlock): number {
  if (a.startMins !== b.startMins) {
    return a.startMins - b.startMins;
  }
  return a.endMins !== b.endMins ? a.endMins - b.endMins : a.item.id.localeCompare(b.item.id);
}

function parseSortedValidBlocks(ctx: VerifierContext, stepId: string): ParsedScheduleBlock[] {
  const validBlocks: ParsedScheduleBlock[] = [];
  for (const item of ctx.plan.schedule) {
    const startMins = parseTimeToMinutes(item.startTime);
    const endMins = parseTimeToMinutes(item.endTime);
    if (!isBlockWithinBounds(startMins, endMins) || startMins === null || endMins === null) {
      ctx.push({
        severity: "blocking",
        rule: VERIFIER_RULES.SCHEDULE_TIME_BOUNDS,
        category: "schedule",
        targetStepId: stepId,
        itemIds: [item.id],
        message: `Schedule block "${item.title}" (${item.startTime}–${item.endTime}) violates ${SCHEDULE_MIN_TIME_LABEL}–${SCHEDULE_MAX_TIME_LABEL} bounds or has startTime >= endTime.`,
        suggestedFix: `Adjust startTime and endTime to valid 24-hour HH:MM values within ${SCHEDULE_MIN_TIME_LABEL}..${SCHEDULE_MAX_TIME_LABEL} with startTime < endTime.`,
      });
      continue;
    }
    validBlocks.push({ item, startMins, endMins });
  }
  return validBlocks.sort(compareParsedBlocks);
}

function checkBlockOverlaps(
  ctx: VerifierContext,
  sortedBlocks: ParsedScheduleBlock[],
  stepId: string
): void {
  for (let i = 0; i < sortedBlocks.length; i += 1) {
    const current = sortedBlocks[i];
    if (current === undefined) {
      continue;
    }
    for (let j = i + 1; j < sortedBlocks.length; j += 1) {
      const next = sortedBlocks[j];
      if (next === undefined || next.startMins >= current.endMins) {
        break;
      }
      ctx.push({
        severity: "blocking",
        rule: VERIFIER_RULES.SCHEDULE_OVERLAP,
        category: "schedule",
        targetStepId: stepId,
        itemIds: [current.item.id, next.item.id],
        message: `Schedule overlap between "${current.item.title}" (${current.item.startTime}–${current.item.endTime}) and "${next.item.title}" (${next.item.startTime}–${next.item.endTime}).`,
        suggestedFix: "Shift one of the blocks so intervals do not overlap.",
      });
    }
  }
}

function pushMissingSetup(ctx: VerifierContext, stepId: string): void {
  ctx.push({
    severity: "blocking",
    rule: VERIFIER_RULES.SCHEDULE_MISSING_SETUP,
    category: "schedule",
    targetStepId: stepId,
    itemIds: [],
    message: 'Schedule is missing a mandatory pre-event "setup" block before guest arrival.',
    suggestedFix:
      'Add a "setup" category block (e.g. venue staging & AV soundcheck) prior to the first guest-facing session.',
  });
}

function checkSetupBlockOrder(
  ctx: VerifierContext,
  sortedBlocks: ParsedScheduleBlock[],
  stepId: string
): void {
  if (!ctx.plan.schedule.some((item) => item.category === "setup")) {
    pushMissingSetup(ctx, stepId);
    return;
  }
  const setup = sortedBlocks.find((b) => b.item.category === "setup");
  const guest = sortedBlocks.find(
    (b) => b.item.category !== "setup" && b.item.category !== "wrap-up"
  );
  if (setup === undefined || guest === undefined || setup.startMins < guest.startMins) {
    return;
  }
  ctx.push({
    severity: "blocking",
    rule: VERIFIER_RULES.SCHEDULE_MISSING_SETUP,
    category: "schedule",
    targetStepId: stepId,
    itemIds: [setup.item.id, guest.item.id],
    message: `Setup block "${setup.item.title}" (${setup.item.startTime}) must occur before the first guest-facing block "${guest.item.title}" (${guest.item.startTime}).`,
    suggestedFix: "Move the setup/AV block earlier so it completes before guests arrive.",
  });
}

function checkTransitionBuffers(
  ctx: VerifierContext,
  sortedBlocks: ParsedScheduleBlock[],
  stepId: string
): void {
  for (let i = 0; i < sortedBlocks.length - 1; i += 1) {
    const prev = sortedBlocks[i];
    const next = sortedBlocks[i + 1];
    if (prev === undefined || next === undefined || next.startMins < prev.endMins) {
      continue;
    }
    const gapMins = next.startMins - prev.endMins;
    if (gapMins >= MIN_BUFFER_MINUTES) {
      continue;
    }
    const severity: Severity =
      gapMins === 0 && ctx.input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD ? "blocking" : "warning";
    ctx.push({
      severity,
      rule: VERIFIER_RULES.SCHEDULE_BUFFER_SHORT,
      category: "schedule",
      targetStepId: stepId,
      itemIds: [prev.item.id, next.item.id],
      message: `Transition buffer between "${prev.item.title}" (${prev.item.endTime}) and "${next.item.title}" (${next.item.startTime}) is ${String(gapMins)} min (minimum ${String(MIN_BUFFER_MINUTES)} min recommended).`,
      suggestedFix: `Insert at least a ${String(MIN_BUFFER_MINUTES)}-minute transition buffer between adjacent blocks.`,
    });
  }
}

/**
 * Verifies all deterministic schedule invariants (24-hour bounds, overlap,
 * pre-event setup ordering, and transition buffers).
 */
export function verifyScheduleRules(ctx: VerifierContext): void {
  const stepId = resolveTargetStepId(ctx.taskGraph, "schedule");
  const sortedBlocks = parseSortedValidBlocks(ctx, stepId);
  checkBlockOverlaps(ctx, sortedBlocks, stepId);
  checkSetupBlockOrder(ctx, sortedBlocks, stepId);
  checkTransitionBuffers(ctx, sortedBlocks, stepId);
}
