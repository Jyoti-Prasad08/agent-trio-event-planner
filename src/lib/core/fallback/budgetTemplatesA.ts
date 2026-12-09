import {
  type BudgetRowSpec,
  type BudgetTemplateContext,
  materializeBudgetRows,
} from "./budgetTemplateUtils";
import type { BudgetTemplateEntry } from "./types";

const FEST_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-stage",
    category: "Venue, Stage Rigging & Permits",
    weight: 28,
    rationale: "Main stage trussing, barricades, and venue permit compliance{WEATHER}.",
  },
  {
    id: "bud-av-lighting",
    category: "Sound, Stage Lighting & AV",
    weight: 20,
    streamWeight: 24,
    isAv: true,
    rationale: "PA line-array sound system, stage monitors, and generator backup{AV}.",
  },
  {
    id: "bud-catering",
    category: "Refreshments & Artist Hospitality",
    ultraTightCategory: "Zero-Cost / Sponsor & BYO Hydration Stations",
    weight: 18,
    isCatering: true,
    rationale: "Stall coordination, crew meals, and hydration stations{CAT}.",
    ultraTightRationale:
      "Zero-cost/in-kind sponsor water stations and BYO refreshments (no commercial catering).",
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
    isSafety: true,
    rationale: "Licensed stewards, fire extinguishers, and on-site medical first-aid desk.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale:
      "Dedicated >= {CONTINGENCY}% reserve for weather delays, extra power, or urgent replacements.",
  },
];

const WORKSHOP_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-infra",
    category: "Workshop Hall, Seating & High-Speed Wi-Fi",
    weight: 26,
    rationale: "Classroom/lab seating, extension boards, and dedicated Wi-Fi{WEATHER}.",
  },
  {
    id: "bud-av-recording",
    category: "Projector, Mic & AV Recording",
    weight: 16,
    streamWeight: 22,
    isAv: true,
    rationale: "HD projection, lapel mics, and power backup{AV}.",
  },
  {
    id: "bud-kits",
    category: "Participant Kits & Printed Workbooks",
    weight: 20,
    rationale: "Notebooks, badges, lab guides, and hands-on stationery supplies.",
  },
  {
    id: "bud-catering",
    category: "Working Lunch, Tea & Coffee Breaks",
    ultraTightCategory: "Zero-Cost / In-Kind Tea & BYO Hydration",
    weight: 20,
    isCatering: true,
    rationale: "Morning tea, working lunch, and afternoon refreshments{CAT}.",
    ultraTightRationale:
      "In-kind/sponsor hydration dispensers and BYO snacks to protect lab quality.",
  },
  {
    id: "bud-safety",
    category: "First-Aid Kit & Operations Support",
    weight: 6,
    isSafety: true,
    rationale: "Registration desk supplies, medical first-aid kit, and emergency signage.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale: "Dedicated >= {CONTINGENCY}% reserve for spare cables, adapters, or extra seats.",
  },
];

const WEDDING_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-mandap",
    category: "Venue, Ceremony Mandap & Seating",
    weight: 28,
    rationale: "Ceremony stage, guest seating, and hospitality lounge{WEATHER}.",
  },
  {
    id: "bud-catering",
    category: "Wedding Feast, Welcome Drinks & Catering",
    ultraTightCategory: "Zero-Cost / Community Kitchen & BYO Hydration",
    weight: 32,
    isCatering: true,
    rationale: "Multi-course banquet service, counters, and service staff{CAT}.",
    ultraTightRationale: "Family-hosted/in-kind community potluck and sponsor beverage counter.",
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
    weight: 10,
    streamWeight: 14,
    isAv: true,
    rationale: "Ceremony PA audio, photography coverage, and genset backup{AV}.",
  },
  {
    id: "bud-safety",
    category: "Guest Marshals, Permits & First-Aid",
    weight: 4,
    isSafety: true,
    rationale: "Parking stewards, noise permit compliance, and family medical first-aid kit.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale:
      "Dedicated >= {CONTINGENCY}% reserve for last-minute guest additions or weather backup.",
  },
];

export function getFestBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(FEST_ROWS, ctx);
}

export function getWorkshopBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(WORKSHOP_ROWS, ctx);
}

export function getWeddingBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(WEDDING_ROWS, ctx);
}
