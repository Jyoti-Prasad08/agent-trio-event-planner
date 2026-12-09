import type { ChecklistPhase } from "../schemas";
import type { ChecklistDraft } from "./types";

export interface DraftSpecRow {
  key: string;
  phase: ChecklistPhase;
  task: string;
  owner: string;
  offset: number;
  lead: number;
  deps?: readonly string[];
  note: string;
}

export function materializeDraftRows(
  rows: readonly DraftSpecRow[],
  dietNote: string
): ChecklistDraft[] {
  return rows.map((row) => ({
    key: row.key,
    phase: row.phase,
    task: row.task,
    owner: row.owner,
    nominalOffsetDays: row.offset,
    nominalLeadDays: row.lead,
    dependsOnKeys: row.deps ? [...row.deps] : [],
    note: row.note === "{DIET}" ? dietNote : row.note,
  }));
}

const FEST_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Confirm festival ground booking, stage footprint, and power load",
    owner: "Production Manager",
    offset: -10,
    lead: 5,
    note: "Lock stage dimensions and generator kVA rating in writing.",
  },
  {
    key: "vendor-lock",
    phase: "pre-event",
    task: "Finalize artist roster, stall allocations, and catering plan",
    owner: "Program Lead",
    offset: -7,
    lead: 4,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "stage-check",
    phase: "day-before",
    task: "Mark stall bays, test lighting truss, and stage signage",
    owner: "Floor Coordinator",
    offset: -1,
    lead: 1,
    deps: ["vendor-lock"],
    note: "Walk entry gates and emergency vehicle lane.",
  },
  {
    key: "doors-brief",
    phase: "event-day",
    task: "Run volunteer & stage crew morning briefing before gates open",
    owner: "Production Manager",
    offset: 0,
    lead: 0,
    deps: ["stage-check"],
    note: "Distribute walkie-talkie channels and emergency escalation card.",
  },
  {
    key: "settlement",
    phase: "post-event",
    task: "Complete artist/vendor payouts and ground cleanliness sign-off",
    owner: "Finance & Ops Lead",
    offset: 2,
    lead: 1,
    deps: ["doors-brief"],
    note: "Archive receipts against budget line items.",
  },
];

const WORKSHOP_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Book workshop room with tiered power strips and high-speed Wi-Fi",
    owner: "Technical Lead",
    offset: -9,
    lead: 4,
    note: "Verify seat count and bandwidth SLA for concurrent users.",
  },
  {
    key: "curriculum-lock",
    phase: "pre-event",
    task: "Publish lab prerequisites, print workbooks, and confirm catering",
    owner: "Lead Instructor",
    offset: -5,
    lead: 3,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "dry-run",
    phase: "day-before",
    task: "Run projector, adapter, and Wi-Fi stress check in workshop room",
    owner: "Technical Lead",
    offset: -1,
    lead: 1,
    deps: ["curriculum-lock"],
    note: "Stage spare HDMI/USB-C adapters and printed handouts.",
  },
  {
    key: "checkin-ready",
    phase: "event-day",
    task: "Open badge check-in desk and verify mentor station readiness",
    owner: "Operations Lead",
    offset: 0,
    lead: 0,
    deps: ["dry-run"],
    note: "Post Wi-Fi credentials clearly at every table.",
  },
  {
    key: "post-survey",
    phase: "post-event",
    task: "Send session slides, recording links, and participant feedback form",
    owner: "Lead Instructor",
    offset: 1,
    lead: 1,
    deps: ["checkin-ready"],
    note: "Compile attendance log and vendor invoice reconciliation.",
  },
];

const WEDDING_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Confirm ceremony hall, mandap layout, and bridal room access",
    owner: "Wedding Planner",
    offset: -14,
    lead: 7,
    note: "Verify elder wheelchair access and shaded waiting lounge.",
  },
  {
    key: "vendor-lock",
    phase: "pre-event",
    task: "Lock catering menu, floral decor brief, and officiant timings",
    owner: "Hospitality Coordinator",
    offset: -7,
    lead: 4,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "rehearsal",
    phase: "day-before",
    task: "Walk ceremony cues with family leads, photographer, and caterer",
    owner: "Wedding Planner",
    offset: -1,
    lead: 1,
    deps: ["vendor-lock"],
    note: "Confirm ceremony ritual items and vendor arrival gate pass.",
  },
  {
    key: "ceremony-ready",
    phase: "event-day",
    task: "Inspect floral setup, hospitality desk, and dining readiness",
    owner: "Hospitality Coordinator",
    offset: 0,
    lead: 0,
    deps: ["rehearsal"],
    note: "Assign dedicated escort for elderly guests and VIP seating.",
  },
  {
    key: "settlement",
    phase: "post-event",
    task: "Settle final vendor balances and collect decor/gift inventory",
    owner: "Wedding Planner",
    offset: 2,
    lead: 1,
    deps: ["ceremony-ready"],
    note: "Confirm return of rented mandap props and photo backup drive.",
  },
];

export function getFestChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(FEST_ROWS, dietNote);
}

export function getWorkshopChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(WORKSHOP_ROWS, dietNote);
}

export function getWeddingChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(WEDDING_ROWS, dietNote);
}
