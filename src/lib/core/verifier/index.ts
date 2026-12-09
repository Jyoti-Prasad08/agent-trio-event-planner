import { classifyArchetype } from "../dates";
import { VERIFIER_RULES } from "../rulesCatalog";
import type { EventInput, Plan, TaskGraph, Violation } from "../schemas";
import { verifyBudgetRules } from "./budgetRules";
import { verifyChecklistRules } from "./checklistRules";
import { verifyScheduleRules } from "./scheduleRules";
import { type VerifierContext, createViolationCollector } from "./types";

export { VERIFIER_RULES };

export interface VerifyPlanParams {
  input: EventInput;
  plan: Plan;
  taskGraph: TaskGraph;
  today: string;
}

function resolveVerifyParams(
  args: [VerifyPlanParams] | [EventInput, Plan, TaskGraph, string]
): VerifyPlanParams {
  if (args.length === 1) {
    return args[0];
  }
  return {
    input: args[0],
    plan: args[1],
    taskGraph: args[2],
    today: args[3],
  };
}

/**
 * Deterministically verifies an event plan against budget, schedule, checklist,
 * lead-time, and scale/venue safety invariants. Acts as the sole source of truth.
 */
export function verifyPlan(
  ...args: [VerifyPlanParams] | [EventInput, Plan, TaskGraph, string]
): Violation[] {
  const { input, plan, taskGraph, today } = resolveVerifyParams(args);
  const { violations, push } = createViolationCollector();
  const ctx: VerifierContext = {
    input,
    plan,
    taskGraph,
    archetype: classifyArchetype(input.eventType),
    today,
    push,
  };

  verifyBudgetRules(ctx);
  verifyScheduleRules(ctx);
  verifyChecklistRules(ctx);

  return violations;
}
