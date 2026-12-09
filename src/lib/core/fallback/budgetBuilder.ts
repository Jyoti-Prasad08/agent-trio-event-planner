import { allocateIntegerRupees, type AllocationWeight } from "../allocator";
import { CONTINGENCY_TARGET_RATIO, LARGE_EVENT_GUEST_THRESHOLD } from "../rulesCatalog";
import type { Archetype, BudgetItem, EventInput } from "../schemas";
import {
  getFestBudgetTemplate,
  getWeddingBudgetTemplate,
  getWorkshopBudgetTemplate,
} from "./budgetTemplatesA";
import type { BudgetTemplateContext } from "./budgetTemplateUtils";
import {
  getBirthdayBudgetTemplate,
  getCommunityBudgetTemplate,
  getCorporateBudgetTemplate,
} from "./budgetTemplatesB";
import type { BudgetTemplateEntry, SafeNotePreferences } from "./types";

const BUDGET_BUILDERS: Readonly<
  Record<Archetype, (ctx: BudgetTemplateContext) => BudgetTemplateEntry[]>
> = {
  fest: getFestBudgetTemplate,
  workshop: getWorkshopBudgetTemplate,
  wedding: getWeddingBudgetTemplate,
  corporate: getCorporateBudgetTemplate,
  birthday: getBirthdayBudgetTemplate,
  community: getCommunityBudgetTemplate,
};

export interface BuildBudgetParams {
  input: EventInput;
  archetype: Archetype;
  prefs: SafeNotePreferences;
  isUltraTight: boolean;
}

function buildTemplateContext(params: BuildBudgetParams): BudgetTemplateContext {
  const { input, prefs, isUltraTight } = params;
  return {
    cateringNoteSuffix: prefs.isVegetarianOrVegan
      ? " (100% vegetarian/vegan menu configuration)"
      : "",
    avNoteSuffix: prefs.wantsLivestream
      ? " plus livestream encoder and redundant upload bandwidth"
      : "",
    weatherVenueSuffix:
      input.venueType === "outdoor" || input.venueType === "hybrid"
        ? " including outdoor weather canopy and waterproof cable protection"
        : "",
    wantsLivestream: prefs.wantsLivestream,
    isUltraTight,
  };
}

export function buildBudgetItems(params: BuildBudgetParams): BudgetItem[] {
  const { input, archetype } = params;
  const entries = BUDGET_BUILDERS[archetype](buildTemplateContext(params));
  const minContingency = Math.ceil(input.budget * CONTINGENCY_TARGET_RATIO - 1e-9);
  const isOutdoorOrHybrid = input.venueType === "outdoor" || input.venueType === "hybrid";

  const weights: AllocationWeight[] = entries.map((entry) => {
    let weight = entry.weight;
    if (!entry.isContingency && input.guestCount >= LARGE_EVENT_GUEST_THRESHOLD && entry.isSafety) {
      weight += 4;
    }
    if (!entry.isContingency && isOutdoorOrHybrid && entry.id.includes("venue")) {
      weight += 4;
    }
    return { id: entry.id, weight, minAmount: entry.isContingency ? minContingency : 0 };
  });

  const allocations = allocateIntegerRupees(input.budget, weights);
  return entries.map((entry) => ({
    id: entry.id,
    category: entry.category,
    allocated: allocations.get(entry.id) ?? 0,
    rationale: entry.rationale,
  }));
}
