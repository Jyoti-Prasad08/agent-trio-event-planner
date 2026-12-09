import { allocateIntegerRupees, type AllocationWeight } from "./allocator";
import { validateChecklistDag, validateTaskGraphDag } from "./dag";
import { classifyArchetype, diffDays, minutesToHHMM, parseTimeToMinutes } from "./dates";
import {
  type Archetype,
  type BudgetItem,
  type ChecklistItem,
  type ChecklistPhase,
  type EventInput,
  type Plan,
  type ScheduleCategory,
  type ScheduleItem,
  type TaskGraph,
  type TaskStep,
  sanitizeNotes,
} from "./schemas";

interface SafeNotePreferences {
  isVegetarianOrVegan: boolean;
  wantsLivestream: boolean;
  durationMode: "standard" | "half_day" | "two_hour";
}

interface BudgetTemplateEntry {
  id: string;
  category: string;
  weight: number;
  rationale: string;
  isCatering?: boolean;
  isContingency?: boolean;
  isAv?: boolean;
  isSafety?: boolean;
}

interface ScheduleTemplateEntry {
  offsetStartMins: number;
  durationMins: number;
  title: string;
  owner: string;
  location: string;
  category: ScheduleCategory;
  note: string;
}

interface ChecklistDraft {
  key: string;
  phase: ChecklistPhase;
  task: string;
  owner: string;
  nominalOffsetDays: number;
  nominalLeadDays: number;
  dependsOnKeys: string[];
  note: string;
}

const ARCHETYPE_PER_GUEST_FLOOR: Readonly<Record<Archetype, number>> = {
  community: 80,
  fest: 120,
  workshop: 150,
  birthday: 250,
  corporate: 400,
  wedding: 600,
};

const VEGETARIAN_VEGAN_REGEX =
  /\b(vegetarian|veg\s*only|pure\s*veg|vegan|plant[\s-]*based)\b/i;
const LIVESTREAM_REGEX =
  /\b(livestream|live[\s-]*stream|youtube\s*live|zoom|webinar|hybrid\s*stream|remote\s*stream)\b/i;
const TWO_HOUR_REGEX = /\b(2[\s-]*hour|two[\s-]*hour|120[\s-]*min)\b/i;
const HALF_DAY_REGEX = /\b(half[\s-]*day|4[\s-]*hour|four[\s-]*hour)\b/i;

function extractSafeNotePreferences(notes?: string): SafeNotePreferences {
  const safe = sanitizeNotes(notes ?? "");
  const isVegetarianOrVegan = VEGETARIAN_VEGAN_REGEX.test(safe);
  const wantsLivestream = LIVESTREAM_REGEX.test(safe);
  let durationMode: SafeNotePreferences["durationMode"] = "standard";
  if (TWO_HOUR_REGEX.test(safe)) {
    durationMode = "two_hour";
  } else if (HALF_DAY_REGEX.test(safe)) {
    durationMode = "half_day";
  }
  return {
    isVegetarianOrVegan,
    wantsLivestream,
    durationMode,
  };
}

function getArchetypeSpecificStep(archetype: Archetype): TaskStep | null {
  switch (archetype) {
    case "fest":
      return {
        id: "step-fest-production",
        title: "Stage Production, Stall Zoning & Crowd Flow",
        assignedTo: "workhorse",
        deliverable: "schedule",
        dependsOn: ["step-schedule"],
        priority: "high",
        constraints: [
          "Coordinate main stage soundcheck before gate opening",
          "Separate performer changeover buffers from audience flow",
        ],
      };
    case "workshop":
      return {
        id: "step-workshop-labs",
        title: "Lab Wi-Fi, Power Strips & Participant Kit Prep",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["step-schedule"],
        priority: "high",
        constraints: [
          "Verify power strip load and Wi-Fi capacity per participant",
          "Prepare printed and digital lab handouts before check-in",
        ],
      };
    case "wedding":
      return {
        id: "step-wedding-hospitality",
        title: "Ceremony Rituals, Hospitality & Vendor Sync",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["step-budget", "step-schedule"],
        priority: "high",
        constraints: [
          "Align priest/officiant, decor, and catering handoff windows",
          "Assign family hospitality lead for VIP and elder assistance",
        ],
      };
    case "corporate":
      return {
        id: "step-corporate-av",
        title: "Executive AV Tech-Check & Stakeholder Runbook",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["step-schedule"],
        priority: "high",
        constraints: [
          "Run full slide/mic dry-run with speakers before doors open",
          "Confirm backup power and network redundancy for presentations",
        ],
      };
    case "birthday":
    case "community":
      return null;
  }
}

/**
 * Builds a deterministic, DAG-valid TaskGraph (4 to 8 steps) whose topology
 * adapts to archetype, guest scale (>= 100), venue type (outdoor/hybrid), and
 * remaining days until the event (< 7).
 */
export function buildFallbackTaskGraph(input: EventInput, today: string): TaskGraph {
  const archetype = classifyArchetype(input.eventType);
  const daysUntilEvent = diffDays(today, input.eventDate);
  const isLargeScale = input.guestCount >= 100;
  const needsWeatherStep =
    input.venueType === "outdoor" || input.venueType === "hybrid";
  const isUrgentTimeline = daysUntilEvent < 7;

  const scheduleDependsOn =
    archetype === "wedding" || archetype === "corporate" ? ["step-budget"] : [];

  const steps: TaskStep[] = [
    {
      id: "step-budget",
      title: `Integer INR Allocation for ${archetype} (${input.guestCount} guests)`,
      assignedTo: "workhorse",
      deliverable: "budget",
      dependsOn: [],
      priority: "critical",
      constraints: [
        `Total allocated INR must equal or stay under ${input.budget}`,
        "Maintain at least 10% dedicated contingency reserve",
      ],
    },
    {
      id: "step-schedule",
      title: `Time-Boxed ${archetype} Run-of-Show Schedule`,
      assignedTo: "workhorse",
      deliverable: "schedule",
      dependsOn: scheduleDependsOn,
      priority: "high",
      constraints: [
        "Include pre-event setup block before guest arrival",
        "Zero overlaps and at least 10-minute transition buffers",
      ],
    },
  ];

  const archetypeStep = getArchetypeSpecificStep(archetype);
  if (archetypeStep !== null) {
    steps.push(archetypeStep);
  }

  if (isLargeScale) {
    steps.push({
      id: "step-safety-crowd",
      title: "Crowd Marshals, Egress Lanes & Venue Permits",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["step-schedule"],
      priority: "critical",
      constraints: [
        `Assign crowd marshals/stewards for ${input.guestCount} guests (>= 100)`,
        "Include municipal/fire venue permit and NOC clearance",
      ],
    });
  }

  if (needsWeatherStep) {
    steps.push({
      id: "step-weather-contingency",
      title: "Rain Canopy, Cable Protection & Indoor Backup",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["step-schedule"],
      priority: "high",
      constraints: [
        `Provide rain/weather backup canopy for ${input.venueType} venue`,
        "Include waterproof cable routing and covered fallback space",
      ],
    });
  }

  if (isUrgentTimeline) {
    steps.push({
      id: "step-urgent-leadtime",
      title: "Expedited Rapid Procurement & Lead-Time Lock",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["step-budget"],
      priority: "critical",
      constraints: [
        `Compress all pre-event lead times within ${Math.max(0, daysUntilEvent)} day(s)`,
        "Use local same-day or ready-stock vendor commitments",
      ],
    });
  }

  const checklistDeps = ["step-budget", "step-schedule"];
  steps.push({
    id: "step-checklist",
    title: "Phased Pre-Event to Post-Event Execution Checklist",
    assignedTo: "workhorse",
    deliverable: "checklist",
    dependsOn: checklistDeps,
    priority: "high",
    constraints: [
      "Form a cycle-free dependency DAG with clear owner roles",
      "Include mandatory first-aid and AV/power readiness checks",
    ],
  });

  const auditDependsOn = steps.map((step) => step.id);
  steps.push({
    id: "step-audit",
    title: "Adversarial Risk, Safety & Constraint Audit",
    assignedTo: "devils_advocate",
    deliverable: "audit",
    dependsOn: auditDependsOn,
    priority: "critical",
    constraints: [
      "Verify budget cap, schedule buffers, lead times, and safety rules",
      "Cite exact item IDs for any blocking or warning findings",
    ],
  });

  const graph: TaskGraph = { steps };
  const validation = validateTaskGraphDag(graph);
  if (!validation.valid) {
    throw new Error(
      `Internal fallback TaskGraph DAG validation failed: ${validation.errors.join("; ")}`
    );
  }
  return graph;
}

function getBudgetTemplate(
  archetype: Archetype,
  prefs: SafeNotePreferences,
  isUltraTight: boolean,
  venueType: EventInput["venueType"]
): BudgetTemplateEntry[] {
  const cateringNoteSuffix = prefs.isVegetarianOrVegan
    ? " (100% vegetarian/vegan menu configuration)"
    : "";
  const avNoteSuffix = prefs.wantsLivestream
    ? " plus livestream encoder and redundant upload bandwidth"
    : "";
  const weatherVenueSuffix =
    venueType === "outdoor" || venueType === "hybrid"
      ? " including outdoor weather canopy and waterproof cable protection"
      : "";

  const templates: Readonly<Record<Archetype, BudgetTemplateEntry[]>> = {
    fest: [
      {
        id: "bud-venue-stage",
        category: "Venue, Stage Rigging & Permits",
        weight: 28,
        rationale: `Main stage trussing, barricades, and venue permit compliance${weatherVenueSuffix}.`,
      },
      {
        id: "bud-av-lighting",
        category: "Sound, Stage Lighting & AV",
        weight: prefs.wantsLivestream ? 24 : 20,
        rationale: `PA line-array sound system, stage monitors, and generator backup${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / Sponsor & BYO Hydration Stations"
          : "Refreshments & Artist Hospitality",
        weight: isUltraTight ? 0 : 18,
        rationale: isUltraTight
          ? "Zero-cost/in-kind sponsor water stations and BYO refreshments (no commercial catering)."
          : `Stall coordination, crew meals, and hydration stations${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-program",
        category: "Artists, Emcee & Cultural Programming",
        weight: 14,
        rationale: "Performance honorariums, stage props, and directional signage.",
      },
      {
        id: "bud-safety",
        category: "Crowd Marshals, Security & First-Aid",
        weight: 8,
        rationale: "Licensed stewards, fire extinguishers, and on-site medical first-aid desk.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for weather delays, extra power, or urgent replacements.",
        isContingency: true,
      },
    ],
    workshop: [
      {
        id: "bud-venue-infra",
        category: "Workshop Hall, Seating & High-Speed Wi-Fi",
        weight: 26,
        rationale: `Classroom/lab seating, extension boards, and dedicated Wi-Fi${weatherVenueSuffix}.`,
      },
      {
        id: "bud-av-recording",
        category: "Projector, Mic & AV Recording",
        weight: prefs.wantsLivestream ? 22 : 16,
        rationale: `HD projection, lapel mics, and power backup${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-kits",
        category: "Participant Kits & Printed Workbooks",
        weight: 20,
        rationale: "Notebooks, badges, lab guides, and hands-on stationery supplies.",
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / In-Kind Tea & BYO Hydration"
          : "Working Lunch, Tea & Coffee Breaks",
        weight: isUltraTight ? 0 : 20,
        rationale: isUltraTight
          ? "In-kind/sponsor hydration dispensers and BYO snacks to protect lab quality."
          : `Morning tea, working lunch, and afternoon refreshments${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-safety",
        category: "First-Aid Kit & Operations Support",
        weight: 6,
        rationale: "Registration desk supplies, medical first-aid kit, and emergency signage.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for spare cables, adapters, or extra seats.",
        isContingency: true,
      },
    ],
    wedding: [
      {
        id: "bud-venue-mandap",
        category: "Venue, Ceremony Mandap & Seating",
        weight: 28,
        rationale: `Ceremony stage, guest seating, and hospitality lounge${weatherVenueSuffix}.`,
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / Community Kitchen & BYO Hydration"
          : "Wedding Feast, Welcome Drinks & Catering",
        weight: isUltraTight ? 0 : 32,
        rationale: isUltraTight
          ? "Family-hosted/in-kind community potluck and sponsor beverage counter."
          : `Multi-course banquet service, counters, and service staff${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-decor",
        category: "Floral Decor, Lighting & Signage",
        weight: 14,
        rationale: "Floral arrangements, entrance arch, and ambient pathway lighting.",
      },
      {
        id: "bud-av-photo",
        category: "Sound, Photography & AV Setup",
        weight: prefs.wantsLivestream ? 14 : 10,
        rationale: `Ceremony PA audio, photography coverage, and genset backup${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-safety",
        category: "Guest Marshals, Permits & First-Aid",
        weight: 4,
        rationale: "Parking stewards, noise permit compliance, and family medical first-aid kit.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for last-minute guest additions or weather backup.",
        isContingency: true,
      },
    ],
    corporate: [
      {
        id: "bud-venue-conf",
        category: "Conference Venue & Breakout Rooms",
        weight: 28,
        rationale: `Plenary auditorium, registration foyer, and directional branding${weatherVenueSuffix}.`,
      },
      {
        id: "bud-av-prod",
        category: "AV Production, Stage Screens & Wi-Fi",
        weight: prefs.wantsLivestream ? 26 : 20,
        rationale: `Dual LED screens, wireless mics, confidence monitor, and UPS backup${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / Sponsor Coffee & BYO Hydration"
          : "Executive Catering & Networking Coffee",
        weight: isUltraTight ? 0 : 24,
        rationale: isUltraTight
          ? "Sponsor-hosted coffee bar and zero-cost water dispensers."
          : `Breakfast reception, buffet lunch, and networking tea service${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-materials",
        category: "Badges, Signage & Speaker Logistics",
        weight: 10,
        rationale: "Lanyards, agenda boards, and speaker green-room essentials.",
      },
      {
        id: "bud-safety",
        category: "Security Marshals, Permits & First-Aid",
        weight: 6,
        rationale: "Badge check security, venue clearance, and standby medical first-aid.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for AV spares, overtime, or travel shifts.",
        isContingency: true,
      },
    ],
    birthday: [
      {
        id: "bud-venue-decor",
        category: "Venue Rental, Theme Decor & Seating",
        weight: 26,
        rationale: `Party zone setup, balloons/lighting, and table seating${weatherVenueSuffix}.`,
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / Potluck Snacks & BYO Drinks"
          : "Celebration Cake, Snacks & Dinner",
        weight: isUltraTight ? 0 : 34,
        rationale: isUltraTight
          ? "Home-baked cake, family potluck dishes, and BYO hydration station."
          : `Custom celebration cake, appetizers, and main meal${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-entertainment",
        category: "Games, Emcee & Return Favors",
        weight: 16,
        rationale: "Hosted party games, music playlist setup, and guest favors.",
      },
      {
        id: "bud-av-photo",
        category: "Music PA, Mic & Photo Memories",
        weight: prefs.wantsLivestream ? 14 : 8,
        rationale: `Portable PA speaker, wireless mic, and photo capture${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-safety",
        category: "First-Aid Kit & Cleanup Supplies",
        weight: 4,
        rationale: "First-aid box, emergency contact card, and waste segregation bags.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for extra platters or weather tarps.",
        isContingency: true,
      },
    ],
    community: [
      {
        id: "bud-venue-permits",
        category: "Community Space, Seating & Permits",
        weight: 24,
        rationale: `Tables, chairs, canopy shelter, and civic venue permit${weatherVenueSuffix}.`,
      },
      {
        id: "bud-av-outreach",
        category: "PA Mic, Announcements & Outreach",
        weight: prefs.wantsLivestream ? 22 : 16,
        rationale: `Megaphone/PA speaker, battery backup, and notice-board flyers${avNoteSuffix}.`,
        isAv: true,
      },
      {
        id: "bud-catering",
        category: isUltraTight
          ? "Zero-Cost / Potluck & BYO Hydration Station"
          : "Community Refreshments & Hydration",
        weight: isUltraTight ? 0 : 22,
        rationale: isUltraTight
          ? "Zero-cost/in-kind neighborhood potluck and BYO refillable water stations."
          : `Water dispensers, tea, and light community snacks${cateringNoteSuffix}.`,
        isCatering: true,
      },
      {
        id: "bud-supplies",
        category: "Volunteer Kits, Gloves & Signage",
        weight: 16,
        rationale: "Volunteer vests, registration sheets, and waste sorting bins.",
      },
      {
        id: "bud-safety",
        category: "First-Aid, Stewards & Emergency Desk",
        weight: 10,
        rationale: "First-aid station, traffic/crowd stewards, and emergency contact board.",
        isSafety: true,
      },
      {
        id: "bud-contingency",
        category: "Contingency Reserve",
        weight: 12,
        rationale: "Dedicated >= 10% reserve for extra water, tarps, or urgent supplies.",
        isContingency: true,
      },
    ],
  };

  return templates[archetype];
}

function buildBudgetItems(
  input: EventInput,
  archetype: Archetype,
  prefs: SafeNotePreferences,
  isUltraTight: boolean
): BudgetItem[] {
  const entries = getBudgetTemplate(archetype, prefs, isUltraTight, input.venueType);
  const minContingency = Math.ceil(input.budget * 0.1 - 1e-9);

  const weights: AllocationWeight[] = entries.map((entry) => {
    let adjustedWeight = entry.weight;
    if (!entry.isContingency && input.guestCount >= 100 && entry.isSafety) {
      adjustedWeight += 4;
    }
    if (
      !entry.isContingency &&
      (input.venueType === "outdoor" || input.venueType === "hybrid") &&
      entry.id.includes("venue")
    ) {
      adjustedWeight += 4;
    }
    return {
      id: entry.id,
      weight: adjustedWeight,
      minAmount: entry.isContingency ? minContingency : 0,
    };
  });

  const allocations = allocateIntegerRupees(input.budget, weights);
  return entries.map((entry) => ({
    id: entry.id,
    category: entry.category,
    allocated: allocations.get(entry.id) ?? 0,
    rationale: entry.rationale,
  }));
}

function getBaseStartMinutes(
  archetype: Archetype,
  durationMode: SafeNotePreferences["durationMode"]
): number {
  if (durationMode === "two_hour") {
    return archetype === "birthday" || archetype === "fest" ? 17 * 60 : 9 * 60;
  }
  if (durationMode === "half_day") {
    return archetype === "birthday" ? 15 * 60 : 8 * 60 + 30;
  }
  switch (archetype) {
    case "fest":
      return 9 * 60;
    case "workshop":
      return 8 * 60 + 30;
    case "wedding":
      return 8 * 60;
    case "corporate":
      return 8 * 60;
    case "birthday":
      return 15 * 60;
    case "community":
      return 7 * 60 + 30;
  }
}

function getScheduleTemplates(
  archetype: Archetype,
  venueType: EventInput["venueType"],
  prefs: SafeNotePreferences
): ScheduleTemplateEntry[] {
  const locationSuffix =
    venueType === "outdoor"
      ? " (Outdoor Grounds)"
      : venueType === "hybrid"
        ? " (Indoor + Outdoor Courtyard)"
        : " (Main Indoor Hall)";
  const vegTag = prefs.isVegetarianOrVegan ? " Vegetarian/vegan menu verified." : "";
  const streamTag = prefs.wantsLivestream
    ? " Livestream feed & audio sync active."
    : "";

  if (prefs.durationMode === "two_hour") {
    const labelMap: Readonly<Record<Archetype, { main: string; breakTitle: string; close: string }>> = {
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
    const labels = labelMap[archetype];
    return [
      {
        offsetStartMins: 0,
        durationMins: 30,
        title: "Pre-Event Venue Setup, Safety & AV Soundcheck",
        owner: "Operations Lead",
        location: `Stage & Entry${locationSuffix}`,
        category: "setup",
        note: `Complete staging, first-aid placement, and mic check before doors open.${streamTag}`,
      },
      {
        offsetStartMins: 40,
        durationMins: 55,
        title: labels.main,
        owner: "Program Lead",
        location: `Primary Zone${locationSuffix}`,
        category: "session",
        note: `Core 2-hour program block with paced transitions.${streamTag}`,
      },
      {
        offsetStartMins: 105,
        durationMins: 25,
        title: labels.breakTitle,
        owner: "Hospitality Coordinator",
        location: `Refreshment Zone${locationSuffix}`,
        category: "break",
        note: `Hydration and guest circulation interval.${vegTag}`,
      },
      {
        offsetStartMins: 140,
        durationMins: 30,
        title: labels.close,
        owner: "Event Coordinator",
        location: `Primary Zone${locationSuffix}`,
        category: "wrap-up",
        note: "Closing announcements, vendor check-out, and clean venue handoff.",
      },
    ];
  }

  if (prefs.durationMode === "half_day") {
    return [
      {
        offsetStartMins: 0,
        durationMins: 45,
        title: "Pre-Event Venue Staging, Permits & AV Check",
        owner: "Operations Lead",
        location: `Full Venue${locationSuffix}`,
        category: "setup",
        note: `Verify power backup, safety marshals, and seating layout.${streamTag}`,
      },
      {
        offsetStartMins: 60,
        durationMins: 75,
        title: `Opening ${archetype.charAt(0).toUpperCase() + archetype.slice(1)} Program Block`,
        owner: "Program Host",
        location: `Main Stage${locationSuffix}`,
        category: "session",
        note: `Guest welcome and primary keynote/activity block.${streamTag}`,
      },
      {
        offsetStartMins: 145,
        durationMins: 40,
        title: "Refreshments, Hydration & Networking Meal",
        owner: "Catering Lead",
        location: `Dining Area${locationSuffix}`,
        category: "meal",
        note: `Staggered serving lines with clearly labeled dietary stations.${vegTag}`,
      },
      {
        offsetStartMins: 195,
        durationMins: 65,
        title: "Interactive Showcase & Closing Session",
        owner: "Program Host",
        location: `Main Stage${locationSuffix}`,
        category: "session",
        note: `Interactive Q&A, awards, or group activity.${streamTag}`,
      },
      {
        offsetStartMins: 270,
        durationMins: 35,
        title: "Controlled Egress, Strike & Post-Event Reset",
        owner: "Operations Lead",
        location: `Full Venue${locationSuffix}`,
        category: "wrap-up",
        note: "Equipment pack-down, waste clearance, and final venue inspection.",
      },
    ];
  }

  switch (archetype) {
    case "fest":
      return [
        {
          offsetStartMins: 0,
          durationMins: 60,
          title: "Stage Rigging, Crowd Barricades & Soundcheck",
          owner: "Production Manager",
          location: `Main Arena${locationSuffix}`,
          category: "setup",
          note: `Complete stage safety walk, genset test, and marshal briefing.${streamTag}`,
        },
        {
          offsetStartMins: 75,
          durationMins: 90,
          title: "Gates Open, Carnival Stalls & Opening Showcase",
          owner: "Floor Coordinator",
          location: `Festival Grounds${locationSuffix}`,
          category: "session",
          note: "Check-in scanning, stall activation, and opening cultural sets.",
        },
        {
          offsetStartMins: 180,
          durationMins: 60,
          title: "Midday Food Court & Hydration Turnover",
          owner: "Hospitality Lead",
          location: `Food Zone${locationSuffix}`,
          category: "meal",
          note: `Managed queue lanes and refillable water stations.${vegTag}`,
        },
        {
          offsetStartMins: 255,
          durationMins: 120,
          title: "Headliner Cultural & Music Performances",
          owner: "Stage Director",
          location: `Main Stage${locationSuffix}`,
          category: "session",
          note: `Managed 15-min artist changeovers and crowd egress lighting.${streamTag}`,
        },
        {
          offsetStartMins: 390,
          durationMins: 45,
          title: "Awards Finale, Controlled Exit & Gear Strike",
          owner: "Security & Ops Lead",
          location: `Main Arena${locationSuffix}`,
          category: "wrap-up",
          note: "Staggered gate exit, AV pack-down, and ground sweep.",
        },
      ];
    case "workshop":
      return [
        {
          offsetStartMins: 0,
          durationMins: 45,
          title: "Lab Power, Wi-Fi Load Test & AV Setup",
          owner: "Technical Lead",
          location: `Workshop Hall${locationSuffix}`,
          category: "setup",
          note: `Test projector, mics, extension strips, and participant kits.${streamTag}`,
        },
        {
          offsetStartMins: 60,
          durationMins: 90,
          title: "Registration, Kickoff & Module 1 Foundations",
          owner: "Lead Instructor",
          location: `Workshop Hall${locationSuffix}`,
          category: "session",
          note: `Hands-on environment check and guided core concepts.${streamTag}`,
        },
        {
          offsetStartMins: 165,
          durationMins: 20,
          title: "Morning Tea & Mentor Check-In Break",
          owner: "Hospitality Coordinator",
          location: `Foyer${locationSuffix}`,
          category: "break",
          note: `Tea, coffee, and informal troubleshooting.${vegTag}`,
        },
        {
          offsetStartMins: 195,
          durationMins: 105,
          title: "Guided Build Sprint & Live Lab Exercises",
          owner: "Lead Instructor",
          location: `Workshop Hall${locationSuffix}`,
          category: "session",
          note: "Small-group mentoring with roving teaching assistants.",
        },
        {
          offsetStartMins: 315,
          durationMins: 50,
          title: "Working Lunch & Peer Networking",
          owner: "Hospitality Coordinator",
          location: `Dining Foyer${locationSuffix}`,
          category: "meal",
          note: `Labeled dietary buffet and hydration refill.${vegTag}`,
        },
        {
          offsetStartMins: 380,
          durationMins: 75,
          title: "Participant Demos, Feedback & Certificates",
          owner: "Program Host",
          location: `Workshop Hall${locationSuffix}`,
          category: "session",
          note: `Demo showcase and resource handoff.${streamTag}`,
        },
        {
          offsetStartMins: 470,
          durationMins: 30,
          title: "Feedback Survey & Hall Reset",
          owner: "Operations Lead",
          location: `Workshop Hall${locationSuffix}`,
          category: "wrap-up",
          note: "Collect loaner hardware, power down AV, and clear tables.",
        },
      ];
    case "wedding":
      return [
        {
          offsetStartMins: 0,
          durationMins: 75,
          title: "Mandap Setup, Floral Inspection & Audio Check",
          owner: "Wedding Planner",
          location: `Ceremony Pavilion${locationSuffix}`,
          category: "setup",
          note: `Verify ceremonial fire/safety clearance, seating, and mic audio.${streamTag}`,
        },
        {
          offsetStartMins: 90,
          durationMins: 45,
          title: "Guest Welcome, Baraat Arrival & Refreshments",
          owner: "Hospitality Host",
          location: `Entrance Courtyard${locationSuffix}`,
          category: "break",
          note: `Welcome beverages, elder seating escort, and shaded waiting.${vegTag}`,
        },
        {
          offsetStartMins: 150,
          durationMins: 120,
          title: "Main Wedding Ceremony & Sacred Rituals",
          owner: "Ceremony Coordinator",
          location: `Ceremony Pavilion${locationSuffix}`,
          category: "session",
          note: `Coordinated photography sightlines and live audio feed.${streamTag}`,
        },
        {
          offsetStartMins: 285,
          durationMins: 90,
          title: "Wedding Banquet Lunch & Family Portraits",
          owner: "Catering Manager",
          location: `Banquet Dining${locationSuffix}`,
          category: "meal",
          note: `Staggered table service, elders served first.${vegTag}`,
        },
        {
          offsetStartMins: 390,
          durationMins: 90,
          title: "Reception Toasts, Music & Cultural Program",
          owner: "Emcee & DJ",
          location: `Celebration Hall${locationSuffix}`,
          category: "session",
          note: "Managed sound levels and family dance showcase.",
        },
        {
          offsetStartMins: 495,
          durationMins: 45,
          title: "Vidaai / Send-Off & Vendor Settlement",
          owner: "Wedding Planner",
          location: `Exit Porch${locationSuffix}`,
          category: "wrap-up",
          note: "Secure gifts/valuables, clear decor rentals, and final check.",
        },
      ];
    case "corporate":
      return [
        {
          offsetStartMins: 0,
          durationMins: 60,
          title: "Auditorium AV Tech-Check, Badges & Security Setup",
          owner: "Production Lead",
          location: `Main Auditorium${locationSuffix}`,
          category: "setup",
          note: `Speaker slide dry-run, wireless mic check, and UPS verification.${streamTag}`,
        },
        {
          offsetStartMins: 75,
          durationMins: 45,
          title: "Delegate Registration & Breakfast Networking",
          owner: "Registration Lead",
          location: `Atrium Foyer${locationSuffix}`,
          category: "break",
          note: `QR badge check-in and morning coffee service.${vegTag}`,
        },
        {
          offsetStartMins: 135,
          durationMins: 90,
          title: "Opening Keynote & Executive Panel",
          owner: "Program Director",
          location: `Main Auditorium${locationSuffix}`,
          category: "session",
          note: `Moderated Q&A and live audience polling.${streamTag}`,
        },
        {
          offsetStartMins: 240,
          durationMins: 60,
          title: "Executive Lunch & Sponsor Showcase",
          owner: "Catering Lead",
          location: `Dining Hall${locationSuffix}`,
          category: "meal",
          note: `Dietary-labeled buffet counters and networking tables.${vegTag}`,
        },
        {
          offsetStartMins: 315,
          durationMins: 105,
          title: "Breakout Strategy Tracks & Townhall Wrap",
          owner: "Track Moderators",
          location: `Breakout Rooms${locationSuffix}`,
          category: "session",
          note: "Time-boxed track synthesis and executive closing commitments.",
        },
        {
          offsetStartMins: 435,
          durationMins: 40,
          title: "Speaker Debrief, AV Strike & Venue Clearance",
          owner: "Operations Lead",
          location: `Main Auditorium${locationSuffix}`,
          category: "wrap-up",
          note: "Collect recordings, settle vendor logs, and confirm clean handoff.",
        },
      ];
    case "birthday":
      return [
        {
          offsetStartMins: 0,
          durationMins: 45,
          title: "Decor Styling, Cake Table & Music PA Setup",
          owner: "Party Host",
          location: `Party Zone${locationSuffix}`,
          category: "setup",
          note: `Secure balloon arches, check speaker mic, and stage first-aid kit.${streamTag}`,
        },
        {
          offsetStartMins: 60,
          durationMins: 45,
          title: "Guest Arrival, Welcome Drinks & Photo Corner",
          owner: "Welcome Coordinator",
          location: `Entry Lounge${locationSuffix}`,
          category: "break",
          note: `Polaroid/photo wall and chilled welcome beverages.${vegTag}`,
        },
        {
          offsetStartMins: 120,
          durationMins: 75,
          title: "Hosted Party Games & Interactive Activities",
          owner: "Emcee / Activity Lead",
          location: `Activity Floor${locationSuffix}`,
          category: "session",
          note: "Inclusive group games and music playlist transitions.",
        },
        {
          offsetStartMins: 210,
          durationMins: 65,
          title: "Cake Cutting Ceremony & Celebration Dinner",
          owner: "Catering & Host",
          location: `Dining Area${locationSuffix}`,
          category: "meal",
          note: `Allergen-labeled cake and buffet dinner service.${vegTag}`,
        },
        {
          offsetStartMins: 290,
          durationMins: 35,
          title: "Return Favors, Goodbyes & Space Cleanup",
          owner: "Party Host",
          location: `Party Zone${locationSuffix}`,
          category: "wrap-up",
          note: "Distribute guest favors, pack gifts, and restore venue.",
        },
      ];
    case "community":
      return [
        {
          offsetStartMins: 0,
          durationMins: 45,
          title: "Canopy, Registration Desk & PA Mic Setup",
          owner: "Site Coordinator",
          location: `Community Plaza${locationSuffix}`,
          category: "setup",
          note: `Set up volunteer check-in, water stations, and first-aid desk.${streamTag}`,
        },
        {
          offsetStartMins: 60,
          durationMins: 90,
          title: "Neighborhood Check-In & Core Community Drive",
          owner: "Volunteer Lead",
          location: `Main Grounds${locationSuffix}`,
          category: "session",
          note: `Brief volunteers on zones, safety protocols, and accessibility.${streamTag}`,
        },
        {
          offsetStartMins: 165,
          durationMins: 45,
          title: "Community Refreshments & Potluck Break",
          owner: "Hospitality Volunteer",
          location: `Shaded Pavilion${locationSuffix}`,
          category: "meal",
          note: `Refillable hydration jugs and labeled community snacks.${vegTag}`,
        },
        {
          offsetStartMins: 225,
          durationMins: 75,
          title: "Open Forum, Recognition & Resource Sharing",
          owner: "Community Organizer",
          location: `Main Grounds${locationSuffix}`,
          category: "session",
          note: "Share outcomes, recognize volunteers, and collect sign-ups.",
        },
        {
          offsetStartMins: 315,
          durationMins: 35,
          title: "Waste Sorting, Equipment Pack-Down & Sign-Off",
          owner: "Site Coordinator",
          location: `Community Plaza${locationSuffix}`,
          category: "wrap-up",
          note: "Verify zero litter, return borrowed gear, and lock venue.",
        },
      ];
  }
}

function buildScheduleItems(
  input: EventInput,
  archetype: Archetype,
  prefs: SafeNotePreferences
): ScheduleItem[] {
  const baseMins = getBaseStartMinutes(archetype, prefs.durationMode);
  const templates = getScheduleTemplates(archetype, input.venueType, prefs);

  const items: ScheduleItem[] = templates.map((tpl, index) => {
    const startMins = Math.min(23 * 60 + 20, baseMins + tpl.offsetStartMins);
    const endMins = Math.min(23 * 60 + 50, startMins + tpl.durationMins);
    return {
      id: `sch-${index + 1}`,
      startTime: minutesToHHMM(startMins),
      endTime: minutesToHHMM(endMins),
      title: tpl.title,
      owner: tpl.owner,
      location: tpl.location,
      category: tpl.category,
      note: tpl.note,
    };
  });

  // Defensive validation: ensure strict non-overlap and >= 5m buffer even if clamped late
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (prev === undefined || curr === undefined) {
      continue;
    }
    const prevEnd = parseTimeToMinutes(prev.endTime) ?? 0;
    const currStart = parseTimeToMinutes(curr.startTime) ?? 0;
    const currEnd = parseTimeToMinutes(curr.endTime) ?? 0;
    if (currStart - prevEnd < 10) {
      const shiftedStart = Math.min(23 * 60 + 40, prevEnd + 10);
      const dur = Math.max(10, currEnd - currStart);
      const shiftedEnd = Math.min(23 * 60 + 55, shiftedStart + dur);
      curr.startTime = minutesToHHMM(shiftedStart);
      curr.endTime = minutesToHHMM(shiftedEnd);
    }
  }

  return items;
}

function getArchetypeChecklistDrafts(
  archetype: Archetype,
  prefs: SafeNotePreferences
): ChecklistDraft[] {
  const dietNote = prefs.isVegetarianOrVegan
    ? "Enforce 100% vegetarian/vegan kitchen separation and allergen labels."
    : "Confirm headcount, dietary tags, and serving line layout.";

  switch (archetype) {
    case "fest":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Confirm festival ground booking, stage footprint, and power load",
          owner: "Production Manager",
          nominalOffsetDays: -10,
          nominalLeadDays: 5,
          dependsOnKeys: [],
          note: "Lock stage dimensions and generator kVA rating in writing.",
        },
        {
          key: "vendor-lock",
          phase: "pre-event",
          task: "Finalize artist roster, stall allocations, and catering plan",
          owner: "Program Lead",
          nominalOffsetDays: -7,
          nominalLeadDays: 4,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "stage-check",
          phase: "day-before",
          task: "Mark stall bays, test lighting truss, and stage signage",
          owner: "Floor Coordinator",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["vendor-lock"],
          note: "Walk entry gates and emergency vehicle lane.",
        },
        {
          key: "doors-brief",
          phase: "event-day",
          task: "Run volunteer & stage crew morning briefing before gates open",
          owner: "Production Manager",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["stage-check"],
          note: "Distribute walkie-talkie channels and emergency escalation card.",
        },
        {
          key: "settlement",
          phase: "post-event",
          task: "Complete artist/vendor payouts and ground cleanliness sign-off",
          owner: "Finance & Ops Lead",
          nominalOffsetDays: 2,
          nominalLeadDays: 1,
          dependsOnKeys: ["doors-brief"],
          note: "Archive receipts against budget line items.",
        },
      ];
    case "workshop":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Book workshop room with tiered power strips and high-speed Wi-Fi",
          owner: "Technical Lead",
          nominalOffsetDays: -9,
          nominalLeadDays: 4,
          dependsOnKeys: [],
          note: "Verify seat count and bandwidth SLA for concurrent users.",
        },
        {
          key: "curriculum-lock",
          phase: "pre-event",
          task: "Publish lab prerequisites, print workbooks, and confirm catering",
          owner: "Lead Instructor",
          nominalOffsetDays: -5,
          nominalLeadDays: 3,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "dry-run",
          phase: "day-before",
          task: "Run projector, adapter, and Wi-Fi stress check in workshop room",
          owner: "Technical Lead",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["curriculum-lock"],
          note: "Stage spare HDMI/USB-C adapters and printed handouts.",
        },
        {
          key: "checkin-ready",
          phase: "event-day",
          task: "Open badge check-in desk and verify mentor station readiness",
          owner: "Operations Lead",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["dry-run"],
          note: "Post Wi-Fi credentials clearly at every table.",
        },
        {
          key: "post-survey",
          phase: "post-event",
          task: "Send session slides, recording links, and participant feedback form",
          owner: "Lead Instructor",
          nominalOffsetDays: 1,
          nominalLeadDays: 1,
          dependsOnKeys: ["checkin-ready"],
          note: "Compile attendance log and vendor invoice reconciliation.",
        },
      ];
    case "wedding":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Confirm ceremony hall, mandap layout, and bridal room access",
          owner: "Wedding Planner",
          nominalOffsetDays: -14,
          nominalLeadDays: 7,
          dependsOnKeys: [],
          note: "Verify elder wheelchair access and shaded waiting lounge.",
        },
        {
          key: "vendor-lock",
          phase: "pre-event",
          task: "Lock catering menu, floral decor brief, and officiant timings",
          owner: "Hospitality Coordinator",
          nominalOffsetDays: -7,
          nominalLeadDays: 4,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "rehearsal",
          phase: "day-before",
          task: "Walk ceremony cues with family leads, photographer, and caterer",
          owner: "Wedding Planner",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["vendor-lock"],
          note: "Confirm ceremony ritual items and vendor arrival gate pass.",
        },
        {
          key: "ceremony-ready",
          phase: "event-day",
          task: "Inspect floral setup, hospitality desk, and dining readiness",
          owner: "Hospitality Coordinator",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["rehearsal"],
          note: "Assign dedicated escort for elderly guests and VIP seating.",
        },
        {
          key: "settlement",
          phase: "post-event",
          task: "Settle final vendor balances and collect decor/gift inventory",
          owner: "Wedding Planner",
          nominalOffsetDays: 2,
          nominalLeadDays: 1,
          dependsOnKeys: ["ceremony-ready"],
          note: "Confirm return of rented mandap props and photo backup drive.",
        },
      ];
    case "corporate":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Lock conference auditorium, breakout rooms, and registration foyer",
          owner: "Operations Lead",
          nominalOffsetDays: -12,
          nominalLeadDays: 5,
          dependsOnKeys: [],
          note: "Confirm badge desk power and loading-bay timing.",
        },
        {
          key: "agenda-lock",
          phase: "pre-event",
          task: "Finalize speaker slide decks, catering counts, and attendee badges",
          owner: "Program Director",
          nominalOffsetDays: -5,
          nominalLeadDays: 3,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "tech-rehearsal",
          phase: "day-before",
          task: "Execute full speaker AV dry-run and confidence monitor check",
          owner: "Production Lead",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["agenda-lock"],
          note: "Load backup slides onto local show laptop.",
        },
        {
          key: "doors-ready",
          phase: "event-day",
          task: "Open delegate badge check-in and confirm green-room briefing",
          owner: "Registration Lead",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["tech-rehearsal"],
          note: "Ensure signage points clearly to plenary and breakouts.",
        },
        {
          key: "debrief",
          phase: "post-event",
          task: "Distribute executive summary, recordings, and reconcile invoices",
          owner: "Program Director",
          nominalOffsetDays: 2,
          nominalLeadDays: 1,
          dependsOnKeys: ["doors-ready"],
          note: "Log attendance metrics and vendor SLA feedback.",
        },
      ];
    case "birthday":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Confirm party venue booking, seating count, and theme layout",
          owner: "Party Host",
          nominalOffsetDays: -7,
          nominalLeadDays: 3,
          dependsOnKeys: [],
          note: "Share clear venue pin and parking details with guests.",
        },
        {
          key: "cake-menu",
          phase: "pre-event",
          task: "Order celebration cake, snacks, and prepare game props/favors",
          owner: "Hospitality Lead",
          nominalOffsetDays: -4,
          nominalLeadDays: 2,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "decor-pack",
          phase: "day-before",
          task: "Pack decor kit, candles, favors, and test party playlist",
          owner: "Party Host",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["cake-menu"],
          note: "Verify cake pickup or delivery time slot.",
        },
        {
          key: "guest-ready",
          phase: "event-day",
          task: "Set up cake table, photo corner, and welcome drink station",
          owner: "Welcome Coordinator",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["decor-pack"],
          note: "Keep allergen labels visible beside snacks and cake.",
        },
        {
          key: "cleanup",
          phase: "post-event",
          task: "Pack leftover cake/gifts, sort waste, and close venue checklist",
          owner: "Party Host",
          nominalOffsetDays: 1,
          nominalLeadDays: 0,
          dependsOnKeys: ["guest-ready"],
          note: "Share event photos with attendees.",
        },
      ];
    case "community":
      return [
        {
          key: "venue-lock",
          phase: "pre-event",
          task: "Confirm community plaza/hall reservation and volunteer roster",
          owner: "Community Organizer",
          nominalOffsetDays: -8,
          nominalLeadDays: 4,
          dependsOnKeys: [],
          note: "Ensure step-free accessible entry for all neighbors.",
        },
        {
          key: "supplies-lock",
          phase: "pre-event",
          task: "Gather registration sheets, signage, hydration jugs, and snacks",
          owner: "Site Coordinator",
          nominalOffsetDays: -4,
          nominalLeadDays: 2,
          dependsOnKeys: ["venue-lock"],
          note: dietNote,
        },
        {
          key: "kit-prep",
          phase: "day-before",
          task: "Bundle volunteer vests, trash bags, and megaphone batteries",
          owner: "Volunteer Lead",
          nominalOffsetDays: -1,
          nominalLeadDays: 1,
          dependsOnKeys: ["supplies-lock"],
          note: "Confirm morning arrival times with zone captains.",
        },
        {
          key: "site-open",
          phase: "event-day",
          task: "Set up check-in table, shaded seating, and hydration station",
          owner: "Site Coordinator",
          nominalOffsetDays: 0,
          nominalLeadDays: 0,
          dependsOnKeys: ["kit-prep"],
          note: "Verify accessibility paths are unobstructed.",
        },
        {
          key: "wrap-tally",
          phase: "post-event",
          task: "Tally attendance, return borrowed equipment, and thank volunteers",
          owner: "Community Organizer",
          nominalOffsetDays: 1,
          nominalLeadDays: 0,
          dependsOnKeys: ["site-open"],
          note: "Publish short community outcome recap.",
        },
      ];
  }
}

function compressOffsetsForHorizon(
  phase: ChecklistPhase,
  nominalOffsetDays: number,
  nominalLeadDays: number,
  daysUntilEvent: number
): { dueOffsetDays: number; leadTimeDays: number } {
  const effectiveWindow = Math.max(0, daysUntilEvent);
  const clampedLead = Math.min(Math.max(0, nominalLeadDays), effectiveWindow);

  if (phase === "post-event") {
    return {
      dueOffsetDays: Math.min(14, Math.max(1, nominalOffsetDays)),
      leadTimeDays: Math.min(clampedLead, effectiveWindow),
    };
  }
  if (phase === "event-day") {
    return {
      dueOffsetDays: 0,
      leadTimeDays: 0,
    };
  }
  if (phase === "day-before") {
    const dueOffsetDays = effectiveWindow >= 1 ? -1 : 0;
    return {
      dueOffsetDays,
      leadTimeDays: Math.min(1, effectiveWindow),
    };
  }

  // pre-event
  if (effectiveWindow === 0) {
    return { dueOffsetDays: 0, leadTimeDays: 0 };
  }
  const absNominal = Math.abs(nominalOffsetDays);
  const compressedAbs = Math.min(absNominal, effectiveWindow);
  return {
    dueOffsetDays: -compressedAbs,
    leadTimeDays: Math.min(clampedLead, effectiveWindow),
  };
}

function buildChecklistItems(
  input: EventInput,
  archetype: Archetype,
  prefs: SafeNotePreferences,
  daysUntilEvent: number,
  isUltraTight: boolean
): ChecklistItem[] {
  const drafts: ChecklistDraft[] = [...getArchetypeChecklistDrafts(archetype, prefs)];
  const perGuest = input.budget / input.guestCount;
  const archetypeFloor = ARCHETYPE_PER_GUEST_FLOOR[archetype];
  const isTightTimeline = daysUntilEvent < 7;

  if (isTightTimeline) {
    drafts.unshift({
      key: "expedited-lock",
      phase: "pre-event",
      task: "Execute expedited <7-day rapid procurement lock and local backup vendors",
      owner: "Operations Lead",
      nominalOffsetDays: -Math.max(0, Math.min(2, Math.max(0, daysUntilEvent))),
      nominalLeadDays: Math.max(0, Math.min(2, Math.max(0, daysUntilEvent))),
      dependsOnKeys: [],
      note: `Accelerated lead-time contingency: compressed all prep within ${Math.max(0, daysUntilEvent)} day(s) using ready-stock suppliers.`,
    });
  }

  if (isUltraTight || perGuest < archetypeFloor) {
    drafts.push({
      key: "zero-cost-mitigation",
      phase: "pre-event",
      task: isUltraTight
        ? "Confirm zero-cost venue waiver, in-kind sponsor commitments, and BYO hydration stations"
        : "Lock sponsor or in-kind cost-sharing offsets for lean per-guest budget",
      owner: "Finance & Sponsorship Lead",
      nominalOffsetDays: -3,
      nominalLeadDays: 2,
      dependsOnKeys: ["venue-lock"],
      note: isUltraTight
        ? `Per-guest budget is INR ${perGuest.toFixed(2)} (< INR 80/guest or micro-event): zero-cost/in-kind/sponsor & BYO hydration replaces commercial catering.`
        : `Document in-kind or sponsor support to supplement lean ${archetype} per-guest allocation.`,
    });
  }

  if (input.guestCount >= 100) {
    drafts.push({
      key: "safety-permits",
      phase: "pre-event",
      task: "Secure municipal venue permit, fire safety NOC, and capacity clearance",
      owner: "Compliance & Safety Lead",
      nominalOffsetDays: -5,
      nominalLeadDays: 4,
      dependsOnKeys: ["venue-lock"],
      note: `Mandatory venue permit and fire NOC for ${input.guestCount} guests (>= 100 scale).`,
    });
    drafts.push({
      key: "safety-marshals",
      phase: "day-before",
      task: `Brief crowd marshals, security stewards, and clear egress lane leads for ${input.guestCount} guests`,
      owner: "Security & Safety Lead",
      nominalOffsetDays: -1,
      nominalLeadDays: 1,
      dependsOnKeys: ["safety-permits"],
      note: "Assign crowd marshals at entry gates, bottlenecks, and emergency exits.",
    });
  }

  if (input.venueType === "outdoor" || input.venueType === "hybrid") {
    drafts.push({
      key: "safety-weather",
      phase: "day-before",
      task: "Install waterproof rain canopy/tent backup and elevated cable protection",
      owner: "Site & Safety Lead",
      nominalOffsetDays: -1,
      nominalLeadDays: 1,
      dependsOnKeys: ["venue-lock"],
      note: `Mandatory weather contingency for ${input.venueType} venue: waterproof tarps, cable ramps, and indoor shelter transition plan.`,
    });
  }

  // Universal mandatory safety & AV readiness checks
  drafts.push({
    key: "safety-av",
    phase: "day-before",
    task: prefs.wantsLivestream
      ? "Verify AV soundcheck, power/generator backup, Wi-Fi, and livestream encoder"
      : "Verify AV microphones, power/generator backup, and Wi-Fi connectivity",
    owner: "Technical & AV Lead",
    nominalOffsetDays: -1,
    nominalLeadDays: 1,
    dependsOnKeys: ["venue-lock"],
    note: prefs.wantsLivestream
      ? "Test mic levels, UPS/generator failover, and dual-link livestream upload."
      : "Test microphones, speakers, projector, Wi-Fi, and backup power readiness.",
  });

  drafts.push({
    key: "safety-first-aid",
    phase: "event-day",
    task: "Stage first-aid medical kit and distribute emergency contacts sheet",
    owner: "Safety & Medical Lead",
    nominalOffsetDays: 0,
    nominalLeadDays: 0,
    dependsOnKeys: [],
    note: "Place stocked first-aid kit at check-in desk with nearest hospital & ambulance contacts.",
  });

  // Sort strictly by phase order so dependencies can be wired acyclically
  const phaseOrder: Readonly<Record<ChecklistPhase, number>> = {
    "pre-event": 0,
    "day-before": 1,
    "event-day": 2,
    "post-event": 3,
  };
  const sortedDrafts = [...drafts].sort(
    (a, b) => phaseOrder[a.phase] - phaseOrder[b.phase]
  );

  const keyToId = new Map<string, string>();
  const keyToIndex = new Map<string, number>();
  sortedDrafts.forEach((draft, idx) => {
    keyToId.set(draft.key, `chk-${idx + 1}`);
    keyToIndex.set(draft.key, idx);
  });

  const checklist: ChecklistItem[] = sortedDrafts.map((draft, idx) => {
    const id = keyToId.get(draft.key) ?? `chk-${idx + 1}`;
    const validDeps: string[] = [];
    for (const depKey of draft.dependsOnKeys) {
      const depIdx = keyToIndex.get(depKey);
      const depId = keyToId.get(depKey);
      // Only link strictly backward in sorted order to mathematically guarantee an acyclic DAG
      if (depIdx !== undefined && depIdx < idx && depId !== undefined) {
        validDeps.push(depId);
      }
    }

    const timing = compressOffsetsForHorizon(
      draft.phase,
      draft.nominalOffsetDays,
      draft.nominalLeadDays,
      daysUntilEvent
    );

    const acceleratedNote =
      isTightTimeline && (draft.phase === "pre-event" || draft.phase === "day-before")
        ? `${draft.note} [Accelerated <7-day timeline]`
        : draft.note;

    return {
      id,
      phase: draft.phase,
      task: draft.task,
      owner: draft.owner,
      dueOffsetDays: timing.dueOffsetDays,
      leadTimeDays: timing.leadTimeDays,
      dependsOn: validDeps,
      note: acceleratedNote,
    };
  });

  const dagCheck = validateChecklistDag(checklist);
  if (!dagCheck.valid) {
    throw new Error(
      `Internal fallback Checklist DAG validation failed: cycles=[${dagCheck.cycleItemIds.join(",")}] missing=[${dagCheck.missingRefErrors.map((e) => e.missingId).join(",")}]`
    );
  }

  return checklist;
}

/**
 * Deterministically generates a domain-authentic, verifier-clean fallback plan
 * ("Track A") across all 6 archetypes with zero LLM or IO dependencies.
 */
export function generateFallbackPlan(
  input: EventInput,
  today: string
): { archetype: Archetype; taskGraph: TaskGraph; plan: Plan } {
  const archetype = classifyArchetype(input.eventType);
  const taskGraph = buildFallbackTaskGraph(input, today);
  const prefs = extractSafeNotePreferences(input.notes);
  const daysUntilEvent = diffDays(today, input.eventDate);
  const perGuest = input.budget / input.guestCount;
  const isUltraTight = perGuest < 80 || input.budget <= 2000;

  const budget = buildBudgetItems(input, archetype, prefs, isUltraTight);
  const schedule = buildScheduleItems(input, archetype, prefs);
  const checklist = buildChecklistItems(
    input,
    archetype,
    prefs,
    daysUntilEvent,
    isUltraTight
  );

  return {
    archetype,
    taskGraph,
    plan: {
      schedule,
      budget,
      checklist,
    },
  };
}
