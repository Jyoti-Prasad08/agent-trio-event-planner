import {
  type BudgetRowSpec,
  type BudgetTemplateContext,
  materializeBudgetRows,
} from "./budgetTemplateUtils";
import type { BudgetTemplateEntry } from "./types";

const CORPORATE_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-conf",
    category: "Conference Venue & Breakout Rooms",
    weight: 28,
    rationale: "Plenary auditorium, registration foyer, and directional branding{WEATHER}.",
  },
  {
    id: "bud-av-prod",
    category: "AV Production, Stage Screens & Wi-Fi",
    weight: 20,
    streamWeight: 26,
    isAv: true,
    rationale: "Dual LED screens, wireless mics, confidence monitor, and UPS backup{AV}.",
  },
  {
    id: "bud-catering",
    category: "Executive Catering & Networking Coffee",
    ultraTightCategory: "Zero-Cost / Sponsor Coffee & BYO Hydration",
    weight: 24,
    isCatering: true,
    rationale: "Breakfast reception, buffet lunch, and networking tea service{CAT}.",
    ultraTightRationale: "Sponsor-hosted coffee bar and zero-cost water dispensers.",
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
    isSafety: true,
    rationale: "Badge check security, venue clearance, and standby medical first-aid.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale: "Dedicated >= {CONTINGENCY}% reserve for AV spares, overtime, or travel shifts.",
  },
];

const BIRTHDAY_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-decor",
    category: "Venue Rental, Theme Decor & Seating",
    weight: 26,
    rationale: "Party zone setup, balloons/lighting, and table seating{WEATHER}.",
  },
  {
    id: "bud-catering",
    category: "Celebration Cake, Snacks & Dinner",
    ultraTightCategory: "Zero-Cost / Potluck Snacks & BYO Drinks",
    weight: 34,
    isCatering: true,
    rationale: "Custom celebration cake, appetizers, and main meal{CAT}.",
    ultraTightRationale: "Home-baked cake, family potluck dishes, and BYO hydration station.",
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
    weight: 8,
    streamWeight: 14,
    isAv: true,
    rationale: "Portable PA speaker, wireless mic, and photo capture{AV}.",
  },
  {
    id: "bud-safety",
    category: "First-Aid Kit & Cleanup Supplies",
    weight: 4,
    isSafety: true,
    rationale: "First-aid box, emergency contact card, and waste segregation bags.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale: "Dedicated >= {CONTINGENCY}% reserve for extra platters or weather tarps.",
  },
];

const COMMUNITY_ROWS: readonly BudgetRowSpec[] = [
  {
    id: "bud-venue-permits",
    category: "Community Space, Seating & Permits",
    weight: 24,
    rationale: "Tables, chairs, canopy shelter, and civic venue permit{WEATHER}.",
  },
  {
    id: "bud-av-outreach",
    category: "PA Mic, Announcements & Outreach",
    weight: 16,
    streamWeight: 22,
    isAv: true,
    rationale: "Megaphone/PA speaker, battery backup, and notice-board flyers{AV}.",
  },
  {
    id: "bud-catering",
    category: "Community Refreshments & Hydration",
    ultraTightCategory: "Zero-Cost / Potluck & BYO Hydration Station",
    weight: 22,
    isCatering: true,
    rationale: "Water dispensers, tea, and light community snacks{CAT}.",
    ultraTightRationale:
      "Zero-cost/in-kind neighborhood potluck and BYO refillable water stations.",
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
    isSafety: true,
    rationale: "First-aid station, traffic/crowd stewards, and emergency contact board.",
  },
  {
    id: "bud-contingency",
    category: "Contingency Reserve",
    weight: 12,
    isContingency: true,
    rationale: "Dedicated >= {CONTINGENCY}% reserve for extra water, tarps, or urgent supplies.",
  },
];

export function getCorporateBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(CORPORATE_ROWS, ctx);
}

export function getBirthdayBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(BIRTHDAY_ROWS, ctx);
}

export function getCommunityBudgetTemplate(ctx: BudgetTemplateContext): BudgetTemplateEntry[] {
  return materializeBudgetRows(COMMUNITY_ROWS, ctx);
}
