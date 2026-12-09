import { parseTimeToMinutes } from "../dates";
import {
  MAX_SCHEDULE_MINUTES,
  MIN_BUFFER_MINUTES,
  MIN_SCHEDULE_MINUTES,
  SCHEDULE_MAX_TIME_LABEL,
  SCHEDULE_MIN_TIME_LABEL,
  VERIFIER_RULES,
} from "../rulesCatalog";
import type { Plan, ScheduleItem } from "../schemas";
import type { ExplainContext, SatisfiedRuleSummary } from "./types";

interface ParsedBlock {
  item: ScheduleItem;
  startMins: number;
  endMins: number;
}

function getSortedValidBlocks(plan: Plan): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  for (const sch of plan.schedule) {
    const s = parseTimeToMinutes(sch.startTime);
    const e = parseTimeToMinutes(sch.endTime);
    if (
      s !== null &&
      e !== null &&
      s >= MIN_SCHEDULE_MINUTES &&
      e <= MAX_SCHEDULE_MINUTES &&
      s < e
    ) {
      blocks.push({ item: sch, startMins: s, endMins: e });
    }
  }
  return blocks.sort((a, b) => {
    if (a.startMins !== b.startMins) {
      return a.startMins - b.startMins;
    }
    return a.endMins !== b.endMins ? a.endMins - b.endMins : a.item.id.localeCompare(b.item.id);
  });
}

function formatEdgeLabel(params: {
  gap: number | null;
  otherGap: number | null;
  blockTitle: string | undefined;
  direction: "after previous" | "before next";
}): string[] {
  if (params.gap === null) {
    return [];
  }
  const titleSuffix = params.otherGap === null ? ` "${params.blockTitle ?? ""}"` : "";
  return [`${String(params.gap)}-minute buffer ${params.direction} block${titleSuffix}`];
}

function formatBufferReason(params: {
  prev: ParsedBlock | undefined;
  next: ParsedBlock | undefined;
  prevGap: number | null;
  nextGap: number | null;
}): string {
  const { prev, next, prevGap, nextGap } = params;
  const parts = [
    ...formatEdgeLabel({
      gap: prevGap,
      otherGap: nextGap,
      blockTitle: prev?.item.title,
      direction: "after previous",
    }),
    ...formatEdgeLabel({
      gap: nextGap,
      otherGap: prevGap,
      blockTitle: next?.item.title,
      direction: "before next",
    }),
  ];
  return parts.length === 0
    ? "Single block in schedule; no transition buffer conflicts"
    : `${parts.join(" and ")} (>= ${String(MIN_BUFFER_MINUTES)} min minimum)`;
}

function getGapIfValid(gap: number | null): boolean {
  return gap === null || gap >= MIN_BUFFER_MINUTES;
}

function checkBufferRule(params: {
  sortedBlocks: ParsedBlock[];
  blockIndex: number;
  hasOverlap: boolean;
  ctx: ExplainContext;
  satisfied: SatisfiedRuleSummary[];
}): void {
  const { sortedBlocks, blockIndex, hasOverlap, ctx, satisfied } = params;
  const current = sortedBlocks[blockIndex];
  if (current === undefined || ctx.itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_BUFFER_SHORT)) {
    return;
  }
  const prev = sortedBlocks[blockIndex - 1];
  const next = sortedBlocks[blockIndex + 1];
  const prevGap = prev !== undefined ? current.startMins - prev.endMins : null;
  const nextGap = next !== undefined ? next.startMins - current.endMins : null;
  if (!hasOverlap && getGapIfValid(prevGap) && getGapIfValid(nextGap)) {
    satisfied.push({
      rule: VERIFIER_RULES.SCHEDULE_BUFFER_SHORT,
      reason: formatBufferReason({ prev, next, prevGap, nextGap }),
    });
  }
}

function explainOverlapAndBuffers(params: {
  item: ScheduleItem;
  sortedBlocks: ParsedBlock[];
  ctx: ExplainContext;
  satisfied: SatisfiedRuleSummary[];
}): void {
  const { item, sortedBlocks, ctx, satisfied } = params;
  const blockIndex = sortedBlocks.findIndex((b) => b.item.id === item.id);
  const current = sortedBlocks[blockIndex];
  if (current === undefined) {
    return;
  }
  const hasOverlap = sortedBlocks.some(
    (other) =>
      other.item.id !== item.id &&
      other.startMins < current.endMins &&
      current.startMins < other.endMins
  );
  const next = sortedBlocks[blockIndex + 1];
  if (!ctx.itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_OVERLAP) && !hasOverlap) {
    const gapDesc =
      next !== undefined
        ? `; ${String(next.startMins - current.endMins)}-minute buffer before next block`
        : " (final block in schedule)";
    satisfied.push({ rule: VERIFIER_RULES.SCHEDULE_OVERLAP, reason: `No time overlap${gapDesc}` });
  }
  checkBufferRule({ sortedBlocks, blockIndex, hasOverlap, ctx, satisfied });
}

function explainSetupRule(params: {
  item: ScheduleItem;
  sortedBlocks: ParsedBlock[];
  ctx: ExplainContext;
  satisfied: SatisfiedRuleSummary[];
}): void {
  const { item, sortedBlocks, ctx, satisfied } = params;
  const earliestSetup = sortedBlocks.find((b) => b.item.category === "setup");
  const earliestGuest = sortedBlocks.find(
    (b) => b.item.category !== "setup" && b.item.category !== "wrap-up"
  );
  const setupOrderValid =
    earliestSetup !== undefined &&
    (earliestGuest === undefined || earliestSetup.startMins < earliestGuest.startMins);

  if (
    !ctx.itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_MISSING_SETUP) &&
    !ctx.planViolatedRules.has(VERIFIER_RULES.SCHEDULE_MISSING_SETUP) &&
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
}

/**
 * Computes satisfied verifier rules for a single schedule block.
 */
export function explainScheduleItem(
  item: ScheduleItem,
  ctx: ExplainContext
): SatisfiedRuleSummary[] {
  const satisfied: SatisfiedRuleSummary[] = [];
  const startMins = parseTimeToMinutes(item.startTime);
  const endMins = parseTimeToMinutes(item.endTime);
  const isValidBounds =
    startMins !== null &&
    endMins !== null &&
    startMins >= MIN_SCHEDULE_MINUTES &&
    endMins <= MAX_SCHEDULE_MINUTES &&
    startMins < endMins;

  if (!ctx.itemViolatedRules.has(VERIFIER_RULES.SCHEDULE_TIME_BOUNDS) && isValidBounds) {
    satisfied.push({
      rule: VERIFIER_RULES.SCHEDULE_TIME_BOUNDS,
      reason: `Valid 24-hour slot ${item.startTime}–${item.endTime} (${String(endMins - startMins)} min) within ${SCHEDULE_MIN_TIME_LABEL}–${SCHEDULE_MAX_TIME_LABEL} bounds`,
    });
  }

  const sortedBlocks = getSortedValidBlocks(ctx.plan);
  if (isValidBounds) {
    explainOverlapAndBuffers({ item, sortedBlocks, ctx, satisfied });
  }
  explainSetupRule({ item, sortedBlocks, ctx, satisfied });
  return satisfied;
}
