"use client";

import {
  Activity,
  AlertTriangle,
  Brain,
  CheckCircle2,
  Clock,
  Hammer,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import type { PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";

export interface LiveRoundSummary {
  round: number;
  blockingCount: number;
  warningCount: number;
  firewallDroppedCount: number;
}

export interface WarRoomProps {
  isStreaming: boolean;
  activeStage: PlanStreamStage | null;
  statusMessage: string;
  roundTraces: RoundTrace[];
  liveRoundSummary: LiveRoundSummary | null;
  result: PlanResult | null;
  errorMessage: string | null;
}

type AgentCardState =
  | "idle"
  | "working"
  | "reworking"
  | "completed"
  | "fallback"
  | "attention"
  | "error";

interface AgentCardMeta {
  id: string;
  name: string;
  role: string;
  state: AgentCardState;
  badgeText: string;
  detailText: string;
}

function renderStatusIcon(state: AgentCardState): React.JSX.Element {
  switch (state) {
    case "working":
    case "reworking":
      return <Activity size={16} aria-hidden="true" />;
    case "completed":
      return <CheckCircle2 size={16} aria-hidden="true" />;
    case "fallback":
    case "attention":
      return <AlertTriangle size={16} aria-hidden="true" />;
    case "error":
      return <XCircle size={16} aria-hidden="true" />;
    case "idle":
    default:
      return <Clock size={16} aria-hidden="true" />;
  }
}

function renderAgentIcon(agentId: string): React.JSX.Element {
  switch (agentId) {
    case "mastermind":
      return <Brain size={18} aria-hidden="true" />;
    case "workhorse":
      return <Hammer size={18} aria-hidden="true" />;
    case "devils_advocate":
    default:
      return <ShieldCheck size={18} aria-hidden="true" />;
  }
}

function badgeClassForState(state: AgentCardState): string {
  switch (state) {
    case "working":
    case "reworking":
      return "badge badge-info";
    case "completed":
      return "badge badge-success";
    case "fallback":
    case "attention":
      return "badge badge-warning";
    case "error":
      return "badge badge-danger";
    case "idle":
    default:
      return "badge badge-neutral";
  }
}

function buildAgentCards(props: WarRoomProps): AgentCardMeta[] {
  const { isStreaming, activeStage, roundTraces, result, errorMessage } = props;
  const fallbackActive =
    result?.mode === "fallback_track_a" ||
    activeStage === "fallback" ||
    roundTraces.some((trace) => trace.fallbackUsed);
  const lastTrace =
    roundTraces.length > 0 ? roundTraces[roundTraces.length - 1] : undefined;

  let mastermindState: AgentCardState = "idle";
  let mastermindBadge = "Idle";
  let mastermindDetail = "Awaiting event constraints to synthesize task DAG.";

  if (errorMessage && !result) {
    mastermindState = "error";
    mastermindBadge = "Halted";
    mastermindDetail = "Run interrupted before completion.";
  } else if (isStreaming && activeStage === "mastermind") {
    mastermindState = "working";
    mastermindBadge = "Working";
    mastermindDetail = "Decomposing event constraints into a dependency DAG.";
  } else if (fallbackActive) {
    mastermindState = "fallback";
    mastermindBadge = "Track A";
    mastermindDetail = result
      ? `Synthesized ${result.taskGraph.steps.length}-step deterministic DAG.`
      : "Synthesizing deterministic fallback task DAG.";
  } else if (result || roundTraces.length > 0 || activeStage === "workhorse" || activeStage === "devils_advocate" || activeStage === "rework") {
    mastermindState = "completed";
    mastermindBadge = "Ready";
    mastermindDetail = result
      ? `Task DAG locked (${result.taskGraph.steps.length} steps).`
      : "Task DAG dispatched to Workhorse and Devil's Advocate.";
  }

  let workhorseState: AgentCardState = "idle";
  let workhorseBadge = "Idle";
  let workhorseDetail = "Awaiting DAG assignment for schedule, budget, and checklist.";

  if (errorMessage && !result) {
    workhorseState = "error";
    workhorseBadge = "Halted";
    workhorseDetail = "Run interrupted before deliverables completed.";
  } else if (isStreaming && activeStage === "workhorse") {
    workhorseState = "working";
    workhorseBadge = "Working";
    workhorseDetail = "Drafting schedule blocks, integer INR split, and checklist.";
  } else if (isStreaming && activeStage === "rework") {
    workhorseState = "reworking";
    workhorseBadge = "Reworking";
    workhorseDetail = "Patching targeted steps flagged by verification.";
  } else if (fallbackActive) {
    workhorseState = "fallback";
    workhorseBadge = "Track A";
    workhorseDetail = "Generated deterministic rule-compliant deliverables.";
  } else if (result) {
    workhorseState = result.converged ? "completed" : "attention";
    workhorseBadge = result.converged ? "Verified" : "Unresolved";
    workhorseDetail = `${result.plan.schedule.length} schedule blocks, ${result.plan.budget.length} budget lines, ${result.plan.checklist.length} tasks.`;
  } else if (lastTrace !== undefined) {
    workhorseState = "completed";
    workhorseBadge = `Round ${lastTrace.round} Drafted`;
    workhorseDetail =
      lastTrace.reworkedStepIds.length > 0
        ? `Reworked ${lastTrace.reworkedStepIds.length} step(s).`
        : "Initial deliverables submitted to verifier.";
  }

  let daState: AgentCardState = "idle";
  let daBadge = "Idle";
  let daDetail = "Awaiting draft deliverables for deterministic + adversarial audit.";

  if (errorMessage && !result) {
    daState = "error";
    daBadge = "Halted";
    daDetail = "Audit did not complete due to execution error.";
  } else if (isStreaming && activeStage === "devils_advocate") {
    daState = "working";
    daBadge = "Auditing";
    daDetail = "Running deterministic verifier and citation firewall audit.";
  } else if (fallbackActive) {
    daState = "fallback";
    daBadge = "Verified (Track A)";
    daDetail = "Deterministic verifier confirmed Track A compliance.";
  } else if (result) {
    daState = result.converged ? "completed" : "attention";
    daBadge = result.converged ? "Converged" : `${result.unresolved.length} Unresolved`;
    daDetail = result.converged
      ? `0 blocking issues after ${result.roundTraces.length} round(s).`
      : `${result.unresolved.length} blocking issue(s) remain after max rounds.`;
  } else if (lastTrace !== undefined) {
    daState = lastTrace.blockingCount === 0 ? "completed" : "attention";
    daBadge =
      lastTrace.blockingCount === 0
        ? "Passed"
        : `${lastTrace.blockingCount} Blocking`;
    daDetail = `Deterministic: ${lastTrace.deterministicViolationCount}, LLM findings: ${lastTrace.llmFindingCount}.`;
  }

  return [
    {
      id: "mastermind",
      name: "Mastermind",
      role: "Architect & DAG Planner",
      state: mastermindState,
      badgeText: mastermindBadge,
      detailText: mastermindDetail,
    },
    {
      id: "workhorse",
      name: "Workhorse",
      role: "Schedule, Budget & Checklist",
      state: workhorseState,
      badgeText: workhorseBadge,
      detailText: workhorseDetail,
    },
    {
      id: "devils_advocate",
      name: "Devil's Advocate",
      role: "Verifier & Citation Firewall",
      state: daState,
      badgeText: daBadge,
      detailText: daDetail,
    },
  ];
}

function buildRoundCountdownSummary(
  roundTraces: RoundTrace[],
  liveRoundSummary: LiveRoundSummary | null,
  result: PlanResult | null
): string {
  const segments = roundTraces.map((trace, index) => {
    const isLast = index === roundTraces.length - 1;
    let suffix = "";
    if (isLast && result) {
      suffix = result.converged ? " (Converged)" : " (Unresolved)";
    } else if (isLast && trace.blockingCount === 0) {
      suffix = " (Converged)";
    }
    return `Round ${trace.round}: ${trace.blockingCount} blocking${suffix}`;
  });

  if (
    liveRoundSummary &&
    !roundTraces.some((trace) => trace.round === liveRoundSummary.round)
  ) {
    segments.push(
      `Round ${liveRoundSummary.round}: ${liveRoundSummary.blockingCount} blocking`
    );
  }

  return segments.join(" -> ");
}

/**
 * Live streaming War Room displaying agent status cards, round convergence timeline,
 * citation firewall drop badge, and Track A fallback banner.
 */
export function WarRoom(props: WarRoomProps): React.JSX.Element {
  const {
    isStreaming,
    activeStage,
    statusMessage,
    roundTraces,
    liveRoundSummary,
    result,
    errorMessage,
  } = props;

  const cards = buildAgentCards(props);

  const totalFirewallDropped =
    roundTraces.reduce((sum, trace) => sum + trace.firewallDroppedCount, 0) +
    (liveRoundSummary &&
    !roundTraces.some((trace) => trace.round === liveRoundSummary.round)
      ? liveRoundSummary.firewallDroppedCount
      : 0);

  const fallbackActive =
    result?.mode === "fallback_track_a" ||
    activeStage === "fallback" ||
    roundTraces.some((trace) => trace.fallbackUsed);

  const fallbackReason =
    roundTraces.find((trace) => trace.fallbackReason)?.fallbackReason ??
    "Gemini unavailable or outage simulation enabled; deterministic Track A planner engaged.";

  const countdownSummary = buildRoundCountdownSummary(
    roundTraces,
    liveRoundSummary,
    result
  );

  return (
    <section className="card war-room" aria-labelledby="war-room-heading">
      <div className="section-header">
        <div>
          <h2 id="war-room-heading" className="section-title">
            Agent War Room
          </h2>
          <p className="section-subtitle">
            Real-time multi-agent orchestration and deterministic verification trace.
          </p>
        </div>

        <div className="war-room-badges">
          {totalFirewallDropped > 0 ? (
            <span className="badge badge-warning">
              <ShieldAlert size={14} aria-hidden="true" />
              <span>
                Firewall dropped {totalFirewallDropped} hallucinated{" "}
                {totalFirewallDropped === 1 ? "citation" : "citations"}
              </span>
            </span>
          ) : null}
          {isStreaming ? (
            <span className="badge badge-info">
              <Activity size={14} aria-hidden="true" />
              <span>Live Stream Active</span>
            </span>
          ) : null}
        </div>
      </div>

      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="live-status-bar"
      >
        <Activity size={16} aria-hidden="true" />
        <span>{statusMessage}</span>
      </div>

      {fallbackActive ? (
        <div role="status" className="banner banner-warning">
          <AlertTriangle size={18} aria-hidden="true" />
          <div>
            <strong>Track A Fallback Active</strong>
            <p className="banner-detail">{fallbackReason}</p>
          </div>
        </div>
      ) : null}

      {errorMessage ? (
        <div role="alert" className="banner banner-danger">
          <XCircle size={18} aria-hidden="true" />
          <div>
            <strong>Planning Request Failed</strong>
            <p className="banner-detail">{errorMessage}</p>
          </div>
        </div>
      ) : null}

      <div className="agent-grid">
        {cards.map((card) => (
          <article key={card.id} className="agent-card">
            <div className="agent-card-top">
              <div className="agent-identity">
                <span className="agent-icon-wrap">
                  {renderAgentIcon(card.id)}
                </span>
                <div>
                  <h3 className="agent-name">{card.name}</h3>
                  <p className="agent-role">{card.role}</p>
                </div>
              </div>
              <span className={badgeClassForState(card.state)}>
                {renderStatusIcon(card.state)}
                <span>{card.badgeText}</span>
              </span>
            </div>
            <p className="agent-detail">{card.detailText}</p>
          </article>
        ))}
      </div>

      {countdownSummary.length > 0 ? (
        <div className="timeline-section" aria-label="Round convergence timeline">
          <h3 className="timeline-heading">Round Timeline</h3>
          <p className="timeline-summary">{countdownSummary}</p>
          <ol className="timeline-list">
            {roundTraces.map((trace) => (
              <li key={trace.round} className="timeline-step">
                <span className="timeline-round">Round {trace.round}</span>
                <span
                  className={
                    trace.blockingCount === 0
                      ? "badge badge-success"
                      : "badge badge-danger"
                  }
                >
                  {trace.blockingCount === 0 ? (
                    <CheckCircle2 size={13} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={13} aria-hidden="true" />
                  )}
                  <span>{trace.blockingCount} blocking</span>
                </span>
                <span className="timeline-meta">
                  {trace.warningCount} warning{trace.warningCount === 1 ? "" : "s"}
                  {trace.firewallDroppedCount > 0
                    ? ` · ${trace.firewallDroppedCount} dropped`
                    : ""}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}
