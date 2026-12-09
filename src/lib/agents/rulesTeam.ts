import { validateTaskGraphDag } from "../core/dag";
import { buildFallbackTaskGraph, generateFallbackPlan } from "../core/fallbackPlanner";
import type { Deliverable, Plan } from "../core/schemas";
import type { DevilsAdvocateResult } from "./devilsAdvocate";
import type { MastermindResult } from "./mastermind";
import type {
  AgentTeamPort,
  AuditPlanParams,
  ExecuteStepsParams,
  PlanTaskGraphParams,
} from "./port";
import type { WorkhorseResult } from "./workhorse";
import { clonePlan } from "./workhorseHelpers";

function planRulesTaskGraph(params: PlanTaskGraphParams): Promise<MastermindResult> {
  const taskGraph = buildFallbackTaskGraph(params.input, params.today);
  const validation = validateTaskGraphDag(taskGraph);
  if (!validation.valid) {
    return Promise.resolve({
      ok: false,
      reason: "invalid_task_graph_dag",
      message: `Track A TaskGraph validation failed: ${validation.errors.join("; ")}`,
      attempts: 0,
    });
  }
  return Promise.resolve({
    ok: true,
    taskGraph,
    layers: validation.layers,
    attempts: 0,
    modelUsed: "track-a-rules",
  });
}

function resolveRequestedDeliverables(params: ExecuteStepsParams): Set<Deliverable> {
  const stepSet = new Set(params.stepIdsToRun);
  const deliverables = new Set<Deliverable>();
  for (const step of params.taskGraph.steps) {
    if (stepSet.has(step.id)) {
      deliverables.add(step.deliverable);
    }
  }
  return deliverables;
}

function mergeFallbackDeliverables(
  existing: Plan,
  fallback: Plan,
  targets: Set<Deliverable>
): Plan {
  const merged = clonePlan(existing);
  if (targets.has("schedule")) merged.schedule = fallback.schedule.map((item) => ({ ...item }));
  if (targets.has("budget")) merged.budget = fallback.budget.map((item) => ({ ...item }));
  if (targets.has("checklist")) {
    merged.checklist = fallback.checklist.map((item) => ({
      ...item,
      dependsOn: [...item.dependsOn],
    }));
  }
  return merged;
}

function executeRulesSteps(params: ExecuteStepsParams): Promise<WorkhorseResult> {
  const { plan: fallbackPlan } = generateFallbackPlan(params.input, params.today);
  const resultPlan =
    params.existingPlan !== undefined && params.stepIdsToRun.length > 0
      ? mergeFallbackDeliverables(
          params.existingPlan,
          fallbackPlan,
          resolveRequestedDeliverables(params)
        )
      : fallbackPlan;
  return Promise.resolve({
    ok: true,
    plan: resultPlan,
    executedStepIds: [...params.stepIdsToRun],
    resolutions: [],
    attempts: 0,
  });
}

function auditRulesPlan(params: AuditPlanParams): Promise<DevilsAdvocateResult> {
  const hasBlocking = params.deterministicViolations.some((v) => v.severity === "blocking");
  return Promise.resolve({
    ok: true,
    verdict: hasBlocking ? "reject" : "approve",
    llmFindingCount: 0,
    firewallDroppedCount: 0,
    survivingFindings: [],
    mergedViolations: params.deterministicViolations,
    attempts: 0,
  });
}

/**
 * Creates a zero-IO, zero-LLM AgentTeamPort wrapping the deterministic Track A planner.
 */
export function createRulesTeam(): AgentTeamPort {
  return {
    mode: "fallback_track_a",
    planTaskGraph: planRulesTaskGraph,
    executeSteps: executeRulesSteps,
    auditPlan: auditRulesPlan,
  };
}
