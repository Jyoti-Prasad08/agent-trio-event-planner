import type { Archetype, ScheduleCategory } from "../schemas";
import type { ScheduleTemplateEntry } from "./types";

export interface ScheduleTemplateContext {
  locationSuffix: string;
  vegTag: string;
  streamTag: string;
}

export interface ScheduleRowSpec {
  offsetStartMins: number;
  durationMins: number;
  category: ScheduleCategory;
  title: string;
  owner: string;
  location: string;
  note: string;
}

export function materializeScheduleRows(
  rows: readonly ScheduleRowSpec[],
  ctx: ScheduleTemplateContext,
  archetypeLabel = ""
): ScheduleTemplateEntry[] {
  return rows.map((row) => ({
    offsetStartMins: row.offsetStartMins,
    durationMins: row.durationMins,
    category: row.category,
    title: row.title.replaceAll("{CAP}", archetypeLabel),
    owner: row.owner,
    location: row.location.replaceAll("{LOC}", ctx.locationSuffix),
    note: row.note.replaceAll("{VEG}", ctx.vegTag).replaceAll("{STREAM}", ctx.streamTag),
  }));
}

const TWO_HOUR_LABELS: Readonly<
  Record<Archetype, { main: string; breakTitle: string; close: string }>
> = {
  fest: {
    main: "Showcase Performances & Open Mic",
    breakTitle: "Stall Walkthrough & Hydration Break",
    close: "Finale Awards & Crowd Egress",
  },
  workshop: {
    main: "Hands-On Guided Lab & Exercise",
    breakTitle: "Q&A Tea & Debugging Break",
    close: "Project Demos & Action Wrap-Up",
  },
  wedding: {
    main: "Ceremony Vows & Blessing Ritual",
    breakTitle: "Welcome Drinks & Family Photos",
    close: "Toast, Sweet Distribution & Send-Off",
  },
  corporate: {
    main: "Executive Keynote & Product Briefing",
    breakTitle: "Networking Coffee & Stakeholder Q&A",
    close: "Action Items & Closing Remarks",
  },
  birthday: {
    main: "Host Welcome, Games & Cake Cutting",
    breakTitle: "Refreshments & Photo Booth Break",
    close: "Music Finale & Return Favors",
  },
  community: {
    main: "Community Briefing & Activity Drive",
    breakTitle: "Hydration & Neighbor Connect Break",
    close: "Impact Tally & Area Reset",
  },
};

const HALF_DAY_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 45,
    category: "setup",
    title: "Pre-Event Venue Staging, Permits & AV Check",
    owner: "Operations Lead",
    location: "Full Venue{LOC}",
    note: "Verify power backup, safety marshals, and seating layout.{STREAM}",
  },
  {
    offsetStartMins: 60,
    durationMins: 75,
    category: "session",
    title: "Opening {CAP} Program Block",
    owner: "Program Host",
    location: "Main Stage{LOC}",
    note: "Guest welcome and primary keynote/activity block.{STREAM}",
  },
  {
    offsetStartMins: 145,
    durationMins: 40,
    category: "meal",
    title: "Refreshments, Hydration & Networking Meal",
    owner: "Catering Lead",
    location: "Dining Area{LOC}",
    note: "Staggered serving lines with clearly labeled dietary stations.{VEG}",
  },
  {
    offsetStartMins: 195,
    durationMins: 65,
    category: "session",
    title: "Interactive Showcase & Closing Session",
    owner: "Program Host",
    location: "Main Stage{LOC}",
    note: "Interactive Q&A, awards, or group activity.{STREAM}",
  },
  {
    offsetStartMins: 270,
    durationMins: 35,
    category: "wrap-up",
    title: "Controlled Egress, Strike & Post-Event Reset",
    owner: "Operations Lead",
    location: "Full Venue{LOC}",
    note: "Equipment pack-down, waste clearance, and final venue inspection.",
  },
];

const TWO_HOUR_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 30,
    category: "setup",
    title: "Pre-Event Venue Setup, Safety & AV Soundcheck",
    owner: "Operations Lead",
    location: "Stage & Entry{LOC}",
    note: "Complete staging, first-aid placement, and mic check before doors open.{STREAM}",
  },
  {
    offsetStartMins: 40,
    durationMins: 55,
    category: "session",
    title: "{MAIN}",
    owner: "Program Lead",
    location: "Primary Zone{LOC}",
    note: "Core 2-hour program block with paced transitions.{STREAM}",
  },
  {
    offsetStartMins: 105,
    durationMins: 25,
    category: "break",
    title: "{BREAK}",
    owner: "Hospitality Coordinator",
    location: "Refreshment Zone{LOC}",
    note: "Hydration and guest circulation interval.{VEG}",
  },
  {
    offsetStartMins: 140,
    durationMins: 30,
    category: "wrap-up",
    title: "{CLOSE}",
    owner: "Event Coordinator",
    location: "Primary Zone{LOC}",
    note: "Closing announcements, vendor check-out, and clean venue handoff.",
  },
];

export function getTwoHourSchedule(
  archetype: Archetype,
  ctx: ScheduleTemplateContext
): ScheduleTemplateEntry[] {
  const labels = TWO_HOUR_LABELS[archetype];
  return materializeScheduleRows(TWO_HOUR_ROWS, ctx).map((entry) => ({
    ...entry,
    title: entry.title
      .replaceAll("{MAIN}", labels.main)
      .replaceAll("{BREAK}", labels.breakTitle)
      .replaceAll("{CLOSE}", labels.close),
  }));
}

export function getHalfDaySchedule(
  archetype: Archetype,
  ctx: ScheduleTemplateContext
): ScheduleTemplateEntry[] {
  const cap = archetype.charAt(0).toUpperCase() + archetype.slice(1);
  return materializeScheduleRows(HALF_DAY_ROWS, ctx, cap);
}
