import { classifyArchetype, diffDays } from "../dates";
import { MICRO_EVENT_BUDGET_THRESHOLD_INR, ULTRA_TIGHT_PER_GUEST_INR } from "../rulesCatalog";
import type { Archetype, EventInput, Plan, TaskGraph } from "../schemas";
import { buildBudgetItems } from "./budgetBuilder";
import { buildChecklistItems } from "./checklistBuilder";
import { buildScheduleItems } from "./scheduleBuilder";
import { buildFallbackTaskGraph } from "./taskGraph";
import { extractSafeNotePreferences } from "./types";

export { buildFallbackTaskGraph };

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
  const isUltraTight =
    perGuest < ULTRA_TIGHT_PER_GUEST_INR || input.budget <= MICRO_EVENT_BUDGET_THRESHOLD_INR;

  const budget = buildBudgetItems({ input, archetype, prefs, isUltraTight });
  const schedule = buildScheduleItems(input, archetype, prefs);
  const checklist = buildChecklistItems({
    input,
    archetype,
    prefs,
    daysUntilEvent,
    isUltraTight,
  });

  return {
    archetype,
    taskGraph,
    plan: { schedule, budget, checklist },
  };
}
