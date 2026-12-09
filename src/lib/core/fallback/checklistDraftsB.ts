import { type DraftSpecRow, materializeDraftRows } from "./checklistDraftsA";
import type { ChecklistDraft } from "./types";

const CORPORATE_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Lock conference auditorium, breakout rooms, and registration foyer",
    owner: "Operations Lead",
    offset: -12,
    lead: 5,
    note: "Confirm badge desk power and loading-bay timing.",
  },
  {
    key: "agenda-lock",
    phase: "pre-event",
    task: "Finalize speaker slide decks, catering counts, and attendee badges",
    owner: "Program Director",
    offset: -5,
    lead: 3,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "tech-rehearsal",
    phase: "day-before",
    task: "Execute full speaker AV dry-run and confidence monitor check",
    owner: "Production Lead",
    offset: -1,
    lead: 1,
    deps: ["agenda-lock"],
    note: "Load backup slides onto local show laptop.",
  },
  {
    key: "doors-ready",
    phase: "event-day",
    task: "Open delegate badge check-in and confirm green-room briefing",
    owner: "Registration Lead",
    offset: 0,
    lead: 0,
    deps: ["tech-rehearsal"],
    note: "Ensure signage points clearly to plenary and breakouts.",
  },
  {
    key: "debrief",
    phase: "post-event",
    task: "Distribute executive summary, recordings, and reconcile invoices",
    owner: "Program Director",
    offset: 2,
    lead: 1,
    deps: ["doors-ready"],
    note: "Log attendance metrics and vendor SLA feedback.",
  },
];

const BIRTHDAY_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Confirm party venue booking, seating count, and theme layout",
    owner: "Party Host",
    offset: -7,
    lead: 3,
    note: "Share clear venue pin and parking details with guests.",
  },
  {
    key: "cake-menu",
    phase: "pre-event",
    task: "Order celebration cake, snacks, and prepare game props/favors",
    owner: "Hospitality Lead",
    offset: -4,
    lead: 2,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "decor-pack",
    phase: "day-before",
    task: "Pack decor kit, candles, favors, and test party playlist",
    owner: "Party Host",
    offset: -1,
    lead: 1,
    deps: ["cake-menu"],
    note: "Verify cake pickup or delivery time slot.",
  },
  {
    key: "guest-ready",
    phase: "event-day",
    task: "Set up cake table, photo corner, and welcome drink station",
    owner: "Welcome Coordinator",
    offset: 0,
    lead: 0,
    deps: ["decor-pack"],
    note: "Keep allergen labels visible beside snacks and cake.",
  },
  {
    key: "cleanup",
    phase: "post-event",
    task: "Pack leftover cake/gifts, sort waste, and close venue checklist",
    owner: "Party Host",
    offset: 1,
    lead: 0,
    deps: ["guest-ready"],
    note: "Share event photos with attendees.",
  },
];

const COMMUNITY_ROWS: readonly DraftSpecRow[] = [
  {
    key: "venue-lock",
    phase: "pre-event",
    task: "Confirm community plaza/hall reservation and volunteer roster",
    owner: "Community Organizer",
    offset: -8,
    lead: 4,
    note: "Ensure step-free accessible entry for all neighbors.",
  },
  {
    key: "supplies-lock",
    phase: "pre-event",
    task: "Gather registration sheets, signage, hydration jugs, and snacks",
    owner: "Site Coordinator",
    offset: -4,
    lead: 2,
    deps: ["venue-lock"],
    note: "{DIET}",
  },
  {
    key: "kit-prep",
    phase: "day-before",
    task: "Bundle volunteer vests, trash bags, and megaphone batteries",
    owner: "Volunteer Lead",
    offset: -1,
    lead: 1,
    deps: ["supplies-lock"],
    note: "Confirm morning arrival times with zone captains.",
  },
  {
    key: "site-open",
    phase: "event-day",
    task: "Set up check-in table, shaded seating, and hydration station",
    owner: "Site Coordinator",
    offset: 0,
    lead: 0,
    deps: ["kit-prep"],
    note: "Verify accessibility paths are unobstructed.",
  },
  {
    key: "wrap-tally",
    phase: "post-event",
    task: "Tally attendance, return borrowed equipment, and thank volunteers",
    owner: "Community Organizer",
    offset: 1,
    lead: 0,
    deps: ["site-open"],
    note: "Publish short community outcome recap.",
  },
];

export function getCorporateChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(CORPORATE_ROWS, dietNote);
}

export function getBirthdayChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(BIRTHDAY_ROWS, dietNote);
}

export function getCommunityChecklistDrafts(dietNote: string): ChecklistDraft[] {
  return materializeDraftRows(COMMUNITY_ROWS, dietNote);
}
