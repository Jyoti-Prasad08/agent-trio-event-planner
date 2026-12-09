import type { LlmClient } from "../llm/types";
import { type DevilsAdvocateResult, runDevilsAdvocate } from "./devilsAdvocate";
import { type MastermindResult, runMastermind } from "./mastermind";
import type {
  AgentTeamPort,
  AuditPlanParams,
  ExecuteStepsParams,
  PlanTaskGraphParams,
} from "./port";
import { type WorkhorseResult, executeWorkhorseSteps } from "./workhorse";

function executeGeminiSteps(
  client: LlmClient,
  params: ExecuteStepsParams
): Promise<WorkhorseResult> {
  return executeWorkhorseSteps({
    client,
    input: params.input,
    archetype: params.archetype,
    today: params.today,
    taskGraph: params.taskGraph,
    stepIdsToRun: params.stepIdsToRun,
    ...(params.existingPlan !== undefined ? { existingPlan: params.existingPlan } : {}),
    ...(params.violationsForSteps !== undefined
      ? { violationsForSteps: params.violationsForSteps }
      : {}),
    ...(params.abortSignal !== undefined ? { abortSignal: params.abortSignal } : {}),
  });
}

/**
 * Creates an AgentTeamPort backed by Gemini structured-output calls
 * (Mastermind, Workhorse, and Devil's Advocate).
 */
export function createGeminiTeam(client: LlmClient): AgentTeamPort {
  return {
    mode: "trio",
    planTaskGraph: (params: PlanTaskGraphParams): Promise<MastermindResult> =>
      runMastermind({ client, ...params }),
    executeSteps: (params: ExecuteStepsParams): Promise<WorkhorseResult> =>
      executeGeminiSteps(client, params),
    auditPlan: (params: AuditPlanParams): Promise<DevilsAdvocateResult> =>
      runDevilsAdvocate({ client, ...params }),
  };
}
