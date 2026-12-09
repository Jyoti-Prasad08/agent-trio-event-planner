import {
  type ScheduleRowSpec,
  type ScheduleTemplateContext,
  materializeScheduleRows,
} from "./scheduleShortTemplates";
import type { ScheduleTemplateEntry } from "./types";

const CORPORATE_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 60,
    category: "setup",
    title: "Auditorium AV Tech-Check, Badges & Security Setup",
    owner: "Production Lead",
    location: "Main Auditorium{LOC}",
    note: "Speaker slide dry-run, wireless mic check, and UPS verification.{STREAM}",
  },
  {
    offsetStartMins: 75,
    durationMins: 45,
    category: "break",
    title: "Delegate Registration & Breakfast Networking",
    owner: "Registration Lead",
    location: "Atrium Foyer{LOC}",
    note: "QR badge check-in and morning coffee service.{VEG}",
  },
  {
    offsetStartMins: 135,
    durationMins: 90,
    category: "session",
    title: "Opening Keynote & Executive Panel",
    owner: "Program Director",
    location: "Main Auditorium{LOC}",
    note: "Moderated Q&A and live audience polling.{STREAM}",
  },
  {
    offsetStartMins: 240,
    durationMins: 60,
    category: "meal",
    title: "Executive Lunch & Sponsor Showcase",
    owner: "Catering Lead",
    location: "Dining Hall{LOC}",
    note: "Dietary-labeled buffet counters and networking tables.{VEG}",
  },
  {
    offsetStartMins: 315,
    durationMins: 105,
    category: "session",
    title: "Breakout Strategy Tracks & Townhall Wrap",
    owner: "Track Moderators",
    location: "Breakout Rooms{LOC}",
    note: "Time-boxed track synthesis and executive closing commitments.",
  },
  {
    offsetStartMins: 435,
    durationMins: 40,
    category: "wrap-up",
    title: "Speaker Debrief, AV Strike & Venue Clearance",
    owner: "Operations Lead",
    location: "Main Auditorium{LOC}",
    note: "Collect recordings, settle vendor logs, and confirm clean handoff.",
  },
];

const BIRTHDAY_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 45,
    category: "setup",
    title: "Decor Styling, Cake Table & Music PA Setup",
    owner: "Party Host",
    location: "Party Zone{LOC}",
    note: "Secure balloon arches, check speaker mic, and stage first-aid kit.{STREAM}",
  },
  {
    offsetStartMins: 60,
    durationMins: 45,
    category: "break",
    title: "Guest Arrival, Welcome Drinks & Photo Corner",
    owner: "Welcome Coordinator",
    location: "Entry Lounge{LOC}",
    note: "Polaroid/photo wall and chilled welcome beverages.{VEG}",
  },
  {
    offsetStartMins: 120,
    durationMins: 75,
    category: "session",
    title: "Hosted Party Games & Interactive Activities",
    owner: "Emcee / Activity Lead",
    location: "Activity Floor{LOC}",
    note: "Inclusive group games and music playlist transitions.",
  },
  {
    offsetStartMins: 210,
    durationMins: 65,
    category: "meal",
    title: "Cake Cutting Ceremony & Celebration Dinner",
    owner: "Catering & Host",
    location: "Dining Area{LOC}",
    note: "Allergen-labeled cake and buffet dinner service.{VEG}",
  },
  {
    offsetStartMins: 290,
    durationMins: 35,
    category: "wrap-up",
    title: "Return Favors, Goodbyes & Space Cleanup",
    owner: "Party Host",
    location: "Party Zone{LOC}",
    note: "Distribute guest favors, pack gifts, and restore venue.",
  },
];

const COMMUNITY_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 45,
    category: "setup",
    title: "Canopy, Registration Desk & PA Mic Setup",
    owner: "Site Coordinator",
    location: "Community Plaza{LOC}",
    note: "Set up volunteer check-in, water stations, and first-aid desk.{STREAM}",
  },
  {
    offsetStartMins: 60,
    durationMins: 90,
    category: "session",
    title: "Neighborhood Check-In & Core Community Drive",
    owner: "Volunteer Lead",
    location: "Main Grounds{LOC}",
    note: "Brief volunteers on zones, safety protocols, and accessibility.{STREAM}",
  },
  {
    offsetStartMins: 165,
    durationMins: 45,
    category: "meal",
    title: "Community Refreshments & Potluck Break",
    owner: "Hospitality Volunteer",
    location: "Shaded Pavilion{LOC}",
    note: "Refillable hydration jugs and labeled community snacks.{VEG}",
  },
  {
    offsetStartMins: 225,
    durationMins: 75,
    category: "session",
    title: "Open Forum, Recognition & Resource Sharing",
    owner: "Community Organizer",
    location: "Main Grounds{LOC}",
    note: "Share outcomes, recognize volunteers, and collect sign-ups.",
  },
  {
    offsetStartMins: 315,
    durationMins: 35,
    category: "wrap-up",
    title: "Waste Sorting, Equipment Pack-Down & Sign-Off",
    owner: "Site Coordinator",
    location: "Community Plaza{LOC}",
    note: "Verify zero litter, return borrowed gear, and lock venue.",
  },
];

export function getCorporateStandardSchedule(
  ctx: ScheduleTemplateContext
): ScheduleTemplateEntry[] {
  return materializeScheduleRows(CORPORATE_ROWS, ctx);
}

export function getBirthdayStandardSchedule(ctx: ScheduleTemplateContext): ScheduleTemplateEntry[] {
  return materializeScheduleRows(BIRTHDAY_ROWS, ctx);
}

export function getCommunityStandardSchedule(
  ctx: ScheduleTemplateContext
): ScheduleTemplateEntry[] {
  return materializeScheduleRows(COMMUNITY_ROWS, ctx);
}
