import type { PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";
import { type CardBody, type CardStatus, getAdvocateCardBody } from "./warRoomSummary";

export { buildRoundCountdownSummary } from "./warRoomSummary";

export interface LiveRoundSummary {
  round: number;
  blockingCount: number;
  warningCount: number;
  firewallDroppedCount: number;
}

export interface WarRoomStateInput {
  isStreaming: boolean;
  activeStage: PlanStreamStage | null;
  roundTraces: RoundTrace[];
  result: PlanResult | null;
  errorMessage: string | null;
}

export type AgentCardState = CardStatus;

export interface AgentCardMeta {
  id: string;
  name: string;
  role: string;
  state: AgentCardState;
  badgeText: string;
  detailText: string;
}

const MASTERMIND_POST_STAGES = new Set<PlanStreamStage>(["workhorse", "devils_advocate", "rework"]);

function resolveHaltedOrFallback(params: {
  input: WarRoomStateInput;
  fallbackActive: boolean;
  haltDetail: string;
  fallbackBody: CardBody;
}): CardBody | null {
  const { input, fallbackActive, haltDetail, fallbackBody } = params;
  if (input.errorMessage && !input.result) {
    return { state: "error", badgeText: "Halted", detailText: haltDetail };
  }
  return fallbackActive ? fallbackBody : null;
}

function hasMastermindStarted(input: WarRoomStateInput): boolean {
  if (input.result !== null || input.roundTraces.length > 0) return true;
  return input.activeStage !== null && MASTERMIND_POST_STAGES.has(input.activeStage);
}

function getMastermindReadyOrIdle(input: WarRoomStateInput): CardBody {
  if (hasMastermindStarted(input)) {
    return {
      state: "completed",
      badgeText: "Ready",
      detailText: input.result
        ? `Task DAG locked (${String(input.result.taskGraph.steps.length)} steps).`
        : "Task DAG dispatched to Workhorse and Devil's Advocate.",
    };
  }
  return {
    state: "idle",
    badgeText: "Idle",
    detailText: "Awaiting event constraints to synthesize task DAG.",
  };
}

function getMastermindMeta(input: WarRoomStateInput, fallbackActive: boolean): CardBody {
  if (input.isStreaming && input.activeStage === "mastermind") {
    return {
      state: "working",
      badgeText: "Working",
      detailText: "Decomposing event constraints into a dependency DAG.",
    };
  }
  const preset = resolveHaltedOrFallback({
    input,
    fallbackActive,
    haltDetail: "Run interrupted before completion.",
    fallbackBody: {
      state: "fallback",
      badgeText: "Track A",
      detailText: input.result
        ? `Synthesized ${String(input.result.taskGraph.steps.length)}-step deterministic DAG.`
        : "Synthesizing deterministic fallback task DAG.",
    },
  });
  return preset ?? getMastermindReadyOrIdle(input);
}

function getWorkhorseLiveOrResultMeta(
  input: WarRoomStateInput,
  lastTrace: RoundTrace | undefined
): CardBody {
  const { result } = input;
  if (result) {
    return {
      state: result.converged ? "completed" : "attention",
      badgeText: result.converged ? "Verified" : "Unresolved",
      detailText: `${String(result.plan.schedule.length)} schedule blocks, ${String(result.plan.budget.length)} budget lines, ${String(result.plan.checklist.length)} tasks.`,
    };
  }
  if (lastTrace !== undefined) {
    return {
      state: "completed",
      badgeText: `Round ${String(lastTrace.round)} Drafted`,
      detailText:
        lastTrace.reworkedStepIds.length > 0
          ? `Reworked ${String(lastTrace.reworkedStepIds.length)} step(s).`
          : "Initial deliverables submitted to verifier.",
    };
  }
  return {
    state: "idle",
    badgeText: "Idle",
    detailText: "Awaiting DAG assignment for schedule, budget, and checklist.",
  };
}

function getWorkhorseMeta(
  input: WarRoomStateInput,
  fallbackActive: boolean,
  lastTrace: RoundTrace | undefined
): CardBody {
  if (input.isStreaming && (input.activeStage === "workhorse" || input.activeStage === "rework")) {
    return input.activeStage === "workhorse"
      ? {
          state: "working",
          badgeText: "Working",
          detailText: "Drafting schedule blocks, integer INR split, and checklist.",
        }
      : {
          state: "reworking",
          badgeText: "Reworking",
          detailText: "Patching targeted steps flagged by verification.",
        };
  }
  const preset = resolveHaltedOrFallback({
    input,
    fallbackActive,
    haltDetail: "Run interrupted before deliverables completed.",
    fallbackBody: {
      state: "fallback",
      badgeText: "Track A",
      detailText: "Generated deterministic rule-compliant deliverables.",
    },
  });
  return preset ?? getWorkhorseLiveOrResultMeta(input, lastTrace);
}

export function buildAgentCards(input: WarRoomStateInput): AgentCardMeta[] {
  const fallbackActive =
    input.result?.mode === "fallback_track_a" ||
    input.activeStage === "fallback" ||
    input.roundTraces.some((trace) => trace.fallbackUsed);
  const lastTrace =
    input.roundTraces.length > 0 ? input.roundTraces[input.roundTraces.length - 1] : undefined;
  return [
    {
      id: "mastermind",
      name: "Mastermind",
      role: "Architect & DAG Planner",
      ...getMastermindMeta(input, fallbackActive),
    },
    {
      id: "workhorse",
      name: "Workhorse",
      role: "Schedule, Budget & Checklist",
      ...getWorkhorseMeta(input, fallbackActive, lastTrace),
    },
    {
      id: "devils_advocate",
      name: "Devil's Advocate",
      role: "Verifier & Citation Firewall",
      ...getAdvocateCardBody(input, fallbackActive, lastTrace),
    },
  ];
}
