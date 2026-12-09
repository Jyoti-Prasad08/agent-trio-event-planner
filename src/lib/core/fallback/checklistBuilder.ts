import { validateChecklistDag } from "../dag";
import { MAX_CHECKLIST_DUE_OFFSET_DAYS, URGENT_TIMELINE_DAYS } from "../rulesCatalog";
import type { Archetype, ChecklistItem, ChecklistPhase } from "../schemas";
import {
  getFestChecklistDrafts,
  getWeddingChecklistDrafts,
  getWorkshopChecklistDrafts,
} from "./checklistDraftsA";
import {
  getBirthdayChecklistDrafts,
  getCommunityChecklistDrafts,
  getCorporateChecklistDrafts,
} from "./checklistDraftsB";
import { type SafetyDraftContext, appendScaleAndSafetyDrafts } from "./checklistSafetyDrafts";
import type { ChecklistDraft } from "./types";

const ARCHETYPE_CHECKLIST_BUILDERS: Readonly<
  Record<Archetype, (dietNote: string) => ChecklistDraft[]>
> = {
  fest: getFestChecklistDrafts,
  workshop: getWorkshopChecklistDrafts,
  wedding: getWeddingChecklistDrafts,
  corporate: getCorporateChecklistDrafts,
  birthday: getBirthdayChecklistDrafts,
  community: getCommunityChecklistDrafts,
};

const PHASE_ORDER: Readonly<Record<ChecklistPhase, number>> = {
  "pre-event": 0,
  "day-before": 1,
  "event-day": 2,
  "post-event": 3,
};

function compressPreEventTiming(
  nominalOffsetDays: number,
  clampedLead: number,
  effectiveWindow: number
): { dueOffsetDays: number; leadTimeDays: number } {
  if (effectiveWindow === 0) {
    return { dueOffsetDays: 0, leadTimeDays: 0 };
  }
  return {
    dueOffsetDays: -Math.min(Math.abs(nominalOffsetDays), effectiveWindow),
    leadTimeDays: Math.min(clampedLead, effectiveWindow),
  };
}

function compressOffsetsForHorizon(params: {
  phase: ChecklistPhase;
  nominalOffsetDays: number;
  nominalLeadDays: number;
  daysUntilEvent: number;
}): { dueOffsetDays: number; leadTimeDays: number } {
  const { phase, nominalOffsetDays, nominalLeadDays, daysUntilEvent } = params;
  const effectiveWindow = Math.max(0, daysUntilEvent);
  const clampedLead = Math.min(Math.max(0, nominalLeadDays), effectiveWindow);
  if (phase === "post-event") {
    return {
      dueOffsetDays: Math.min(MAX_CHECKLIST_DUE_OFFSET_DAYS, Math.max(1, nominalOffsetDays)),
      leadTimeDays: clampedLead,
    };
  }
  if (phase === "event-day") return { dueOffsetDays: 0, leadTimeDays: 0 };
  if (phase === "day-before") {
    return {
      dueOffsetDays: effectiveWindow >= 1 ? -1 : 0,
      leadTimeDays: Math.min(1, effectiveWindow),
    };
  }
  return compressPreEventTiming(nominalOffsetDays, clampedLead, effectiveWindow);
}

function formatDraftNote(draft: ChecklistDraft, daysUntilEvent: number): string {
  const isAccelerated =
    daysUntilEvent < URGENT_TIMELINE_DAYS &&
    (draft.phase === "pre-event" || draft.phase === "day-before");
  return isAccelerated
    ? `${draft.note} [Accelerated <${String(URGENT_TIMELINE_DAYS)}-day timeline]`
    : draft.note;
}

function buildSingleChecklistItem(params: {
  draft: ChecklistDraft;
  idx: number;
  keyToId: ReadonlyMap<string, string>;
  keyToIndex: ReadonlyMap<string, number>;
  daysUntilEvent: number;
}): ChecklistItem {
  const { draft, idx, keyToId, keyToIndex, daysUntilEvent } = params;
  const validDeps = draft.dependsOnKeys.flatMap((depKey) => {
    const depIdx = keyToIndex.get(depKey);
    const depId = keyToId.get(depKey);
    return depIdx !== undefined && depIdx < idx && depId !== undefined ? [depId] : [];
  });
  const timing = compressOffsetsForHorizon({
    phase: draft.phase,
    nominalOffsetDays: draft.nominalOffsetDays,
    nominalLeadDays: draft.nominalLeadDays,
    daysUntilEvent,
  });
  return {
    id: keyToId.get(draft.key) ?? `chk-${String(idx + 1)}`,
    phase: draft.phase,
    task: draft.task,
    owner: draft.owner,
    dueOffsetDays: timing.dueOffsetDays,
    leadTimeDays: timing.leadTimeDays,
    dependsOn: validDeps,
    note: formatDraftNote(draft, daysUntilEvent),
  };
}

function materializeDrafts(
  sortedDrafts: ChecklistDraft[],
  daysUntilEvent: number
): ChecklistItem[] {
  const keyToId = new Map<string, string>();
  const keyToIndex = new Map<string, number>();
  sortedDrafts.forEach((draft, idx) => {
    keyToId.set(draft.key, `chk-${String(idx + 1)}`);
    keyToIndex.set(draft.key, idx);
  });
  return sortedDrafts.map((draft, idx) =>
    buildSingleChecklistItem({ draft, idx, keyToId, keyToIndex, daysUntilEvent })
  );
}

export function buildChecklistItems(ctx: SafetyDraftContext): ChecklistItem[] {
  const dietNote = ctx.prefs.isVegetarianOrVegan
    ? "Enforce 100% vegetarian/vegan kitchen separation and allergen labels."
    : "Confirm headcount, dietary tags, and serving line layout.";

  const drafts = [...ARCHETYPE_CHECKLIST_BUILDERS[ctx.archetype](dietNote)];
  appendScaleAndSafetyDrafts(drafts, ctx);

  const sortedDrafts = [...drafts].sort((a, b) => PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase]);
  const checklist = materializeDrafts(sortedDrafts, ctx.daysUntilEvent);
  const dagCheck = validateChecklistDag(checklist);

  if (!dagCheck.valid) {
    throw new Error(
      `Internal fallback Checklist DAG validation failed: cycles=[${dagCheck.cycleItemIds.join(",")}] missing=[${dagCheck.missingRefErrors.map((e) => e.missingId).join(",")}]`
    );
  }
  return checklist;
}
