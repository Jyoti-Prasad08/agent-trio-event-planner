import type { PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";
import type { LiveRoundSummary } from "./warRoomMeta";

export interface CardStateInput {
  isStreaming: boolean;
  activeStage: PlanStreamStage | null;
  roundTraces: RoundTrace[];
  result: PlanResult | null;
  errorMessage: string | null;
}

export type CardStatus =
  "idle" | "working" | "reworking" | "completed" | "fallback" | "attention" | "error";

export interface CardBody {
  state: CardStatus;
  badgeText: string;
  detailText: string;
}

function resolveAdvocateIdleOrDone(
  result: PlanResult | null,
  lastTrace: RoundTrace | undefined
): CardBody {
  if (result) {
    return {
      state: result.converged ? "completed" : "attention",
      badgeText: result.converged ? "Converged" : `${String(result.unresolved.length)} Unresolved`,
      detailText: result.converged
        ? `0 blocking issues after ${String(result.roundTraces.length)} round(s).`
        : `${String(result.unresolved.length)} blocking issue(s) remain after max rounds.`,
    };
  }
  if (lastTrace !== undefined) {
    return {
      state: lastTrace.blockingCount === 0 ? "completed" : "attention",
      badgeText:
        lastTrace.blockingCount === 0 ? "Passed" : `${String(lastTrace.blockingCount)} Blocking`,
      detailText: `Deterministic: ${String(lastTrace.deterministicViolationCount)}, LLM findings: ${String(lastTrace.llmFindingCount)}.`,
    };
  }
  return {
    state: "idle",
    badgeText: "Idle",
    detailText: "Awaiting draft deliverables for deterministic + adversarial audit.",
  };
}

export function getAdvocateCardBody(
  input: CardStateInput,
  fallbackActive: boolean,
  lastTrace: RoundTrace | undefined
): CardBody {
  if (input.isStreaming && input.activeStage === "devils_advocate") {
    return {
      state: "working",
      badgeText: "Auditing",
      detailText: "Running deterministic verifier and citation firewall audit.",
    };
  }
  if (input.errorMessage && !input.result) {
    return {
      state: "error",
      badgeText: "Halted",
      detailText: "Audit did not complete due to execution error.",
    };
  }
  if (fallbackActive) {
    return {
      state: "fallback",
      badgeText: "Verified (Track A)",
      detailText: "Deterministic verifier confirmed Track A compliance.",
    };
  }
  return resolveAdvocateIdleOrDone(input.result, lastTrace);
}

export function buildRoundCountdownSummary(
  roundTraces: RoundTrace[],
  liveRoundSummary: LiveRoundSummary | null,
  result: PlanResult | null
): string {
  const segments = roundTraces.map((trace, index) => {
    const isLast = index === roundTraces.length - 1;
    let suffix = "";
    if (isLast && result) suffix = result.converged ? " (Converged)" : " (Unresolved)";
    else if (isLast && trace.blockingCount === 0) suffix = " (Converged)";
    return `Round ${String(trace.round)}: ${String(trace.blockingCount)} blocking${suffix}`;
  });
  if (liveRoundSummary && !roundTraces.some((trace) => trace.round === liveRoundSummary.round)) {
    segments.push(
      `Round ${String(liveRoundSummary.round)}: ${String(liveRoundSummary.blockingCount)} blocking`
    );
  }
  return segments.join(" -> ");
}
