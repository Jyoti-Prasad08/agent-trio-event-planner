import {
  type ScheduleRowSpec,
  type ScheduleTemplateContext,
  materializeScheduleRows,
} from "./scheduleShortTemplates";
import type { ScheduleTemplateEntry } from "./types";

const FEST_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 60,
    category: "setup",
    title: "Stage Rigging, Crowd Barricades & Soundcheck",
    owner: "Production Manager",
    location: "Main Arena{LOC}",
    note: "Complete stage safety walk, genset test, and marshal briefing.{STREAM}",
  },
  {
    offsetStartMins: 75,
    durationMins: 90,
    category: "session",
    title: "Gates Open, Carnival Stalls & Opening Showcase",
    owner: "Floor Coordinator",
    location: "Festival Grounds{LOC}",
    note: "Check-in scanning, stall activation, and opening cultural sets.",
  },
  {
    offsetStartMins: 180,
    durationMins: 60,
    category: "meal",
    title: "Midday Food Court & Hydration Turnover",
    owner: "Hospitality Lead",
    location: "Food Zone{LOC}",
    note: "Managed queue lanes and refillable water stations.{VEG}",
  },
  {
    offsetStartMins: 255,
    durationMins: 120,
    category: "session",
    title: "Headliner Cultural & Music Performances",
    owner: "Stage Director",
    location: "Main Stage{LOC}",
    note: "Managed 15-min artist changeovers and crowd egress lighting.{STREAM}",
  },
  {
    offsetStartMins: 390,
    durationMins: 45,
    category: "wrap-up",
    title: "Awards Finale, Controlled Exit & Gear Strike",
    owner: "Security & Ops Lead",
    location: "Main Arena{LOC}",
    note: "Staggered gate exit, AV pack-down, and ground sweep.",
  },
];

const WORKSHOP_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 45,
    category: "setup",
    title: "Lab Power, Wi-Fi Load Test & AV Setup",
    owner: "Technical Lead",
    location: "Workshop Hall{LOC}",
    note: "Test projector, mics, extension strips, and participant kits.{STREAM}",
  },
  {
    offsetStartMins: 60,
    durationMins: 90,
    category: "session",
    title: "Registration, Kickoff & Module 1 Foundations",
    owner: "Lead Instructor",
    location: "Workshop Hall{LOC}",
    note: "Hands-on environment check and guided core concepts.{STREAM}",
  },
  {
    offsetStartMins: 165,
    durationMins: 20,
    category: "break",
    title: "Morning Tea & Mentor Check-In Break",
    owner: "Hospitality Coordinator",
    location: "Foyer{LOC}",
    note: "Tea, coffee, and informal troubleshooting.{VEG}",
  },
  {
    offsetStartMins: 195,
    durationMins: 105,
    category: "session",
    title: "Guided Build Sprint & Live Lab Exercises",
    owner: "Lead Instructor",
    location: "Workshop Hall{LOC}",
    note: "Small-group mentoring with roving teaching assistants.",
  },
  {
    offsetStartMins: 315,
    durationMins: 50,
    category: "meal",
    title: "Working Lunch & Peer Networking",
    owner: "Hospitality Coordinator",
    location: "Dining Foyer{LOC}",
    note: "Labeled dietary buffet and hydration refill.{VEG}",
  },
  {
    offsetStartMins: 380,
    durationMins: 75,
    category: "session",
    title: "Participant Demos, Feedback & Certificates",
    owner: "Program Host",
    location: "Workshop Hall{LOC}",
    note: "Demo showcase and resource handoff.{STREAM}",
  },
  {
    offsetStartMins: 470,
    durationMins: 30,
    category: "wrap-up",
    title: "Feedback Survey & Hall Reset",
    owner: "Operations Lead",
    location: "Workshop Hall{LOC}",
    note: "Collect loaner hardware, power down AV, and clear tables.",
  },
];

const WEDDING_ROWS: readonly ScheduleRowSpec[] = [
  {
    offsetStartMins: 0,
    durationMins: 75,
    category: "setup",
    title: "Mandap Setup, Floral Inspection & Audio Check",
    owner: "Wedding Planner",
    location: "Ceremony Pavilion{LOC}",
    note: "Verify ceremonial fire/safety clearance, seating, and mic audio.{STREAM}",
  },
  {
    offsetStartMins: 90,
    durationMins: 45,
    category: "break",
    title: "Guest Welcome, Baraat Arrival & Refreshments",
    owner: "Hospitality Host",
    location: "Entrance Courtyard{LOC}",
    note: "Welcome beverages, elder seating escort, and shaded waiting.{VEG}",
  },
  {
    offsetStartMins: 150,
    durationMins: 120,
    category: "session",
    title: "Main Wedding Ceremony & Sacred Rituals",
    owner: "Ceremony Coordinator",
    location: "Ceremony Pavilion{LOC}",
    note: "Coordinated photography sightlines and live audio feed.{STREAM}",
  },
  {
    offsetStartMins: 285,
    durationMins: 90,
    category: "meal",
    title: "Wedding Banquet Lunch & Family Portraits",
    owner: "Catering Manager",
    location: "Banquet Dining{LOC}",
    note: "Staggered table service, elders served first.{VEG}",
  },
  {
    offsetStartMins: 390,
    durationMins: 90,
    category: "session",
    title: "Reception Toasts, Music & Cultural Program",
    owner: "Emcee & DJ",
    location: "Celebration Hall{LOC}",
    note: "Managed sound levels and family dance showcase.",
  },
  {
    offsetStartMins: 495,
    durationMins: 45,
    category: "wrap-up",
    title: "Vidaai / Send-Off & Vendor Settlement",
    owner: "Wedding Planner",
    location: "Exit Porch{LOC}",
    note: "Secure gifts/valuables, clear decor rentals, and final check.",
  },
];

export function getFestStandardSchedule(ctx: ScheduleTemplateContext): ScheduleTemplateEntry[] {
  return materializeScheduleRows(FEST_ROWS, ctx);
}

export function getWorkshopStandardSchedule(ctx: ScheduleTemplateContext): ScheduleTemplateEntry[] {
  return materializeScheduleRows(WORKSHOP_ROWS, ctx);
}

export function getWeddingStandardSchedule(ctx: ScheduleTemplateContext): ScheduleTemplateEntry[] {
  return materializeScheduleRows(WEDDING_ROWS, ctx);
}
