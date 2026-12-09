import { validateTaskGraphDag } from "../dag";
import { classifyArchetype, diffDays } from "../dates";
import {
  CONTINGENCY_TARGET_PCT,
  DEFAULT_SETUP_BUFFER_MINUTES,
  LARGE_EVENT_GUEST_THRESHOLD,
  URGENT_TIMELINE_DAYS,
} from "../rulesCatalog";
import type { Archetype, EventInput, TaskGraph, TaskStep } from "../schemas";

const ARCHETYPE_EXTRA_STEP: Readonly<Record<Archetype, TaskStep | null>> = {
  fest: {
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
  },
  workshop: {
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
  },
  wedding: {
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
  },
  corporate: {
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
  },
  birthday: null,
  community: null,
};

function buildBaseSteps(input: EventInput, archetype: Archetype): TaskStep[] {
  const scheduleDeps = archetype === "wedding" || archetype === "corporate" ? ["step-budget"] : [];
  return [
    {
      id: "step-budget",
      title: `Integer INR Allocation for ${archetype} (${String(input.guestCount)} guests)`,
      assignedTo: "workhorse",
      deliverable: "budget",
      dependsOn: [],
      priority: "critical",
      constraints: [
        `Total allocated INR must equal or stay under ${String(input.budget)}`,
        `Maintain at least ${String(CONTINGENCY_TARGET_PCT)}% dedicated contingency reserve`,
      ],
    },
    {
      id: "step-schedule",
      title: `Time-Boxed ${archetype} Run-of-Show Schedule`,
      assignedTo: "workhorse",
      deliverable: "schedule",
      dependsOn: scheduleDeps,
      priority: "high",
      constraints: [
        "Include pre-event setup block before guest arrival",
        `Zero overlaps and at least ${String(DEFAULT_SETUP_BUFFER_MINUTES)}-minute transition buffers`,
      ],
    },
  ];
}

function buildScaleSafetyStep(guestCount: number): TaskStep {
  return {
    id: "step-safety-crowd",
    title: "Crowd Marshals, Egress Lanes & Venue Permits",
    assignedTo: "workhorse",
    deliverable: "checklist",
    dependsOn: ["step-schedule"],
    priority: "critical",
    constraints: [
      `Assign crowd marshals/stewards for ${String(guestCount)} guests (>= ${String(LARGE_EVENT_GUEST_THRESHOLD)})`,
      "Include municipal/fire venue permit and NOC clearance",
    ],
  };
}

function buildWeatherContingencyStep(venueType: EventInput["venueType"]): TaskStep {
  return {
    id: "step-weather-contingency",
    title: "Rain Canopy, Cable Protection & Indoor Backup",
    assignedTo: "workhorse",
    deliverable: "checklist",
    dependsOn: ["step-schedule"],
    priority: "high",
    constraints: [
      `Provide rain/weather backup canopy for ${venueType} venue`,
      "Include waterproof cable routing and covered fallback space",
    ],
  };
}

function buildUrgentLeadTimeStep(daysUntilEvent: number): TaskStep {
  return {
    id: "step-urgent-leadtime",
    title: "Expedited Rapid Procurement & Lead-Time Lock",
    assignedTo: "workhorse",
    deliverable: "checklist",
    dependsOn: ["step-budget"],
    priority: "critical",
    constraints: [
      `Compress all pre-event lead times within ${String(Math.max(0, daysUntilEvent))} day(s)`,
      "Use local same-day or ready-stock vendor commitments",
    ],
  };
}

function appendVenueAndScaleSteps(
  steps: TaskStep[],
  input: EventInput,
  daysUntilEvent: number
): void {
  if (input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD) {
    steps.push(buildScaleSafetyStep(input.guestCount));
  }
  if (input.venueType === "outdoor" || input.venueType === "hybrid") {
    steps.push(buildWeatherContingencyStep(input.venueType));
  }
  if (daysUntilEvent < URGENT_TIMELINE_DAYS) {
    steps.push(buildUrgentLeadTimeStep(daysUntilEvent));
  }
}

function appendFinalSteps(steps: TaskStep[]): void {
  steps.push({
    id: "step-checklist",
    title: "Phased Pre-Event to Post-Event Execution Checklist",
    assignedTo: "workhorse",
    deliverable: "checklist",
    dependsOn: ["step-budget", "step-schedule"],
    priority: "high",
    constraints: [
      "Form a cycle-free dependency DAG with clear owner roles",
      "Include mandatory first-aid and AV/power readiness checks",
    ],
  });
  steps.push({
    id: "step-audit",
    title: "Adversarial Risk, Safety & Constraint Audit",
    assignedTo: "devils_advocate",
    deliverable: "audit",
    dependsOn: steps.map((step) => step.id),
    priority: "critical",
    constraints: [
      "Verify budget cap, schedule buffers, lead times, and safety rules",
      "Cite exact item IDs for any blocking or warning findings",
    ],
  });
}

/**
 * Builds a deterministic, DAG-valid TaskGraph (4 to 8 steps) whose topology adapts to context.
 */
export function buildFallbackTaskGraph(input: EventInput, today: string): TaskGraph {
  const archetype = classifyArchetype(input.eventType);
  const daysUntilEvent = diffDays(today, input.eventDate);
  const steps = buildBaseSteps(input, archetype);
  const extra = ARCHETYPE_EXTRA_STEP[archetype];
  if (extra !== null) {
    steps.push(extra);
  }
  appendVenueAndScaleSteps(steps, input, daysUntilEvent);
  appendFinalSteps(steps);
  const graph: TaskGraph = { steps };
  const validation = validateTaskGraphDag(graph);
  if (!validation.valid) {
    throw new Error(
      `Internal fallback TaskGraph DAG validation failed: ${validation.errors.join("; ")}`
    );
  }
  return graph;
}
