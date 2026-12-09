import type { Archetype, EventInput, Plan, PlanMode, TaskGraph, Violation } from "../core/schemas";
import type { DevilsAdvocateResult } from "./devilsAdvocate";
import type { MastermindResult } from "./mastermind";
import type { WorkhorseResult, WorkhorseViolationsInput } from "./workhorse";

export interface PlanTaskGraphParams {
  input: EventInput;
  archetype: Archetype;
  today: string;
  abortSignal?: AbortSignal | undefined;
}

export interface ExecuteStepsParams {
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  stepIdsToRun: string[];
  existingPlan?: Plan | undefined;
  violationsForSteps?: WorkhorseViolationsInput | undefined;
  abortSignal?: AbortSignal | undefined;
}

export interface AuditPlanParams {
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  plan: Plan;
  deterministicViolations: Violation[];
  abortSignal?: AbortSignal | undefined;
}

export interface AgentTeamPort {
  readonly mode: PlanMode;
  planTaskGraph(params: PlanTaskGraphParams): Promise<MastermindResult>;
  executeSteps(params: ExecuteStepsParams): Promise<WorkhorseResult>;
  auditPlan(params: AuditPlanParams): Promise<DevilsAdvocateResult>;
}
