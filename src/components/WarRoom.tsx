"use client";

import { Activity, ShieldAlert } from "lucide-react";
import type { PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";
import { AgentCard, RoundTimeline, WarRoomBanners } from "./WarRoomSections";
import { type LiveRoundSummary, buildAgentCards, buildRoundCountdownSummary } from "./warRoomMeta";

export type { LiveRoundSummary };

export interface WarRoomProps {
  isStreaming: boolean;
  activeStage: PlanStreamStage | null;
  statusMessage: string;
  roundTraces: RoundTrace[];
  liveRoundSummary: LiveRoundSummary | null;
  result: PlanResult | null;
  errorMessage: string | null;
}

function computeWarRoomSummary(props: Readonly<WarRoomProps>): {
  totalFirewallDropped: number;
  fallbackActive: boolean;
  fallbackReason: string;
} {
  const { activeStage, roundTraces, liveRoundSummary, result } = props;
  const hasLiveUnmerged =
    liveRoundSummary !== null && !roundTraces.some((t) => t.round === liveRoundSummary.round);
  const unmerged = hasLiveUnmerged ? liveRoundSummary.firewallDroppedCount : 0;
  const totalFirewallDropped =
    roundTraces.reduce((sum, trace) => sum + trace.firewallDroppedCount, 0) + unmerged;
  const fallbackActive =
    result?.mode === "fallback_track_a" ||
    activeStage === "fallback" ||
    roundTraces.some((t) => t.fallbackUsed);
  const fallbackReason =
    roundTraces.find((t) => t.fallbackReason)?.fallbackReason ??
    "Gemini unavailable or outage simulation enabled; deterministic Track A planner engaged.";
  return { totalFirewallDropped, fallbackActive, fallbackReason };
}

function WarRoomHeader({
  totalFirewallDropped,
  isStreaming,
}: Readonly<{
  totalFirewallDropped: number;
  isStreaming: boolean;
}>): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="war-room-heading" className="m-0 text-xl font-bold text-slate-900">
          Agent War Room
        </h2>
        <p className="mt-1 mb-0 text-sm text-slate-600">
          Real-time multi-agent orchestration and deterministic verification trace.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {totalFirewallDropped > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
            <ShieldAlert size={14} aria-hidden="true" />
            <span>
              Firewall dropped {totalFirewallDropped} hallucinated{" "}
              {totalFirewallDropped === 1 ? "citation" : "citations"}
            </span>
          </span>
        ) : null}
        {isStreaming ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-blue-300 bg-blue-100 px-2.5 py-0.5 text-xs font-bold text-blue-800">
            <Activity size={14} aria-hidden="true" />
            <span>Live Stream Active</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Live streaming War Room displaying agent status cards, round convergence timeline,
 * citation firewall drop badge, and Track A fallback banner.
 */
export function WarRoom(props: Readonly<WarRoomProps>): React.JSX.Element {
  const {
    isStreaming,
    activeStage,
    statusMessage,
    roundTraces,
    liveRoundSummary,
    result,
    errorMessage,
  } = props;
  const cards = buildAgentCards({ isStreaming, activeStage, roundTraces, result, errorMessage });
  const { totalFirewallDropped, fallbackActive, fallbackReason } = computeWarRoomSummary(props);

  return (
    <section
      className="print-card flex flex-col gap-4 rounded-[10px] border border-slate-300 bg-white p-5 shadow-xs"
      aria-labelledby="war-room-heading"
    >
      <WarRoomHeader totalFirewallDropped={totalFirewallDropped} isStreaming={isStreaming} />
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-2.5 text-sm font-medium"
      >
        <Activity size={16} aria-hidden="true" />
        <span>{statusMessage}</span>
      </div>
      <WarRoomBanners
        fallbackActive={fallbackActive}
        fallbackReason={fallbackReason}
        errorMessage={errorMessage}
      />
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3.5">
        {cards.map((card) => (
          <AgentCard key={card.id} card={card} />
        ))}
      </div>
      <RoundTimeline
        countdownSummary={buildRoundCountdownSummary(roundTraces, liveRoundSummary, result)}
        roundTraces={roundTraces}
      />
    </section>
  );
}
