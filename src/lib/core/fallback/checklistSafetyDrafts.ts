import {
  ARCHETYPE_PER_GUEST_MIN_INR,
  LARGE_EVENT_GUEST_THRESHOLD,
  ULTRA_TIGHT_PER_GUEST_INR,
  URGENT_TIMELINE_DAYS,
} from "../rulesCatalog";
import type { Archetype, EventInput } from "../schemas";
import type { ChecklistDraft, SafeNotePreferences } from "./types";

export interface SafetyDraftContext {
  input: EventInput;
  archetype: Archetype;
  prefs: SafeNotePreferences;
  daysUntilEvent: number;
  isUltraTight: boolean;
}

function appendUrgentTimelineDraft(drafts: ChecklistDraft[], daysUntilEvent: number): void {
  if (daysUntilEvent >= URGENT_TIMELINE_DAYS) return;
  const win = Math.min(2, Math.max(0, daysUntilEvent));
  drafts.unshift({
    key: "expedited-lock",
    phase: "pre-event",
    task: `Execute expedited <${String(URGENT_TIMELINE_DAYS)}-day rapid procurement lock and local backup vendors`,
    owner: "Operations Lead",
    nominalOffsetDays: -win,
    nominalLeadDays: win,
    dependsOnKeys: [],
    note: `Accelerated lead-time contingency: compressed all prep within ${String(Math.max(0, daysUntilEvent))} day(s) using ready-stock suppliers.`,
  });
}

function appendLowCostDraft(drafts: ChecklistDraft[], ctx: SafetyDraftContext): void {
  const perGuest = ctx.input.budget / ctx.input.guestCount;
  if (!ctx.isUltraTight && perGuest >= ARCHETYPE_PER_GUEST_MIN_INR[ctx.archetype]) return;
  drafts.push({
    key: "zero-cost-mitigation",
    phase: "pre-event",
    task: ctx.isUltraTight
      ? "Confirm zero-cost venue waiver, in-kind sponsor commitments, and BYO hydration stations"
      : "Lock sponsor or in-kind cost-sharing offsets for lean per-guest budget",
    owner: "Finance & Sponsorship Lead",
    nominalOffsetDays: -3,
    nominalLeadDays: 2,
    dependsOnKeys: ["venue-lock"],
    note: ctx.isUltraTight
      ? `Per-guest budget is INR ${perGuest.toFixed(2)} (< INR ${String(ULTRA_TIGHT_PER_GUEST_INR)}/guest or micro-event): zero-cost/in-kind/sponsor & BYO hydration replaces commercial catering.`
      : `Document in-kind or sponsor support to supplement lean ${ctx.archetype} per-guest allocation.`,
  });
}

function appendCrowdSafetyDrafts(drafts: ChecklistDraft[], guestCount: number): void {
  if (guestCount < LARGE_EVENT_GUEST_THRESHOLD) return;
  drafts.push(
    {
      key: "safety-permits",
      phase: "pre-event",
      task: "Secure municipal venue permit, fire safety NOC, and capacity clearance",
      owner: "Compliance & Safety Lead",
      nominalOffsetDays: -5,
      nominalLeadDays: 4,
      dependsOnKeys: ["venue-lock"],
      note: `Mandatory venue permit and fire NOC for ${String(guestCount)} guests (>= ${String(LARGE_EVENT_GUEST_THRESHOLD)} scale).`,
    },
    {
      key: "safety-marshals",
      phase: "day-before",
      task: `Brief crowd marshals, security stewards, and clear egress lane leads for ${String(guestCount)} guests`,
      owner: "Security & Safety Lead",
      nominalOffsetDays: -1,
      nominalLeadDays: 1,
      dependsOnKeys: ["safety-permits"],
      note: "Assign crowd marshals at entry gates, bottlenecks, and emergency exits.",
    }
  );
}

function appendWeatherSafetyDraft(
  drafts: ChecklistDraft[],
  venueType: EventInput["venueType"]
): void {
  if (venueType !== "outdoor" && venueType !== "hybrid") return;
  drafts.push({
    key: "safety-weather",
    phase: "day-before",
    task: "Install waterproof rain canopy/tent backup and elevated cable protection",
    owner: "Site & Safety Lead",
    nominalOffsetDays: -1,
    nominalLeadDays: 1,
    dependsOnKeys: ["venue-lock"],
    note: `Mandatory weather contingency for ${venueType} venue: waterproof tarps, cable ramps, and indoor shelter transition plan.`,
  });
}

function appendAvAndFirstAidDrafts(drafts: ChecklistDraft[], wantsLivestream: boolean): void {
  drafts.push(
    {
      key: "safety-av",
      phase: "day-before",
      task: wantsLivestream
        ? "Verify AV soundcheck, power/generator backup, Wi-Fi, and livestream encoder"
        : "Verify AV microphones, power/generator backup, and Wi-Fi connectivity",
      owner: "Technical & AV Lead",
      nominalOffsetDays: -1,
      nominalLeadDays: 1,
      dependsOnKeys: ["venue-lock"],
      note: wantsLivestream
        ? "Test mic levels, UPS/generator failover, and dual-link livestream upload."
        : "Test microphones, speakers, projector, Wi-Fi, and backup power readiness.",
    },
    {
      key: "safety-first-aid",
      phase: "event-day",
      task: "Stage first-aid medical kit and distribute emergency contacts sheet",
      owner: "Safety & Medical Lead",
      nominalOffsetDays: 0,
      nominalLeadDays: 0,
      dependsOnKeys: [],
      note: "Place stocked first-aid kit at check-in desk with nearest hospital & ambulance contacts.",
    }
  );
}

export function appendScaleAndSafetyDrafts(
  drafts: ChecklistDraft[],
  ctx: SafetyDraftContext
): void {
  appendUrgentTimelineDraft(drafts, ctx.daysUntilEvent);
  appendLowCostDraft(drafts, ctx);
  appendCrowdSafetyDrafts(drafts, ctx.input.guestCount);
  appendWeatherSafetyDraft(drafts, ctx.input.venueType);
  appendAvAndFirstAidDrafts(drafts, ctx.prefs.wantsLivestream);
}
