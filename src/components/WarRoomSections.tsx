import { Activity, AlertTriangle, CheckCircle2, Clock, XCircle } from "lucide-react";
import type { RoundTrace } from "../lib/core/schemas";
import { AgentMark } from "./AgentMark";
import type { AgentCardMeta, AgentCardState } from "./warRoomMeta";

const BADGE_CLASS: Readonly<Record<AgentCardState, string>> = {
  working: "border-blue-300 bg-blue-100 text-blue-800",
  reworking: "border-blue-300 bg-blue-100 text-blue-800",
  completed: "border-emerald-300 bg-emerald-100 text-emerald-800",
  fallback: "border-amber-300 bg-amber-100 text-amber-800",
  attention: "border-amber-300 bg-amber-100 text-amber-800",
  error: "border-red-300 bg-red-100 text-red-800",
  idle: "border-slate-300 bg-slate-100 text-slate-900",
};

function renderStatusIcon(state: AgentCardState): React.JSX.Element {
  if (state === "working" || state === "reworking")
    return <Activity size={16} aria-hidden="true" />;
  if (state === "completed") return <CheckCircle2 size={16} aria-hidden="true" />;
  if (state === "fallback" || state === "attention")
    return <AlertTriangle size={16} aria-hidden="true" />;
  if (state === "error") return <XCircle size={16} aria-hidden="true" />;
  return <Clock size={16} aria-hidden="true" />;
}

function renderAgentIcon(agentId: string): React.JSX.Element {
  if (agentId === "mastermind") return <AgentMark agent="mastermind" size={18} />;
  if (agentId === "workhorse") return <AgentMark agent="workhorse" size={18} />;
  return <AgentMark agent="devils_advocate" size={18} />;
}

export function AgentCard({ card }: Readonly<{ card: AgentCardMeta }>): React.JSX.Element {
  return (
    <article className="rounded-lg border border-slate-300 bg-slate-50 p-3.5">
      <div className="mb-2 flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-700">
            {renderAgentIcon(card.id)}
          </span>
          <div>
            <h3 className="m-0 text-[0.98rem] font-bold">{card.name}</h3>
            <p className="m-0 text-xs text-slate-600">{card.role}</p>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold whitespace-nowrap ${BADGE_CLASS[card.state]}`}
        >
          {renderStatusIcon(card.state)}
          <span>{card.badgeText}</span>
        </span>
      </div>
      <p className="m-0 text-sm text-slate-900">{card.detailText}</p>
    </article>
  );
}

export function RoundTimeline({
  countdownSummary,
  roundTraces,
}: Readonly<{
  countdownSummary: string;
  roundTraces: RoundTrace[];
}>): React.JSX.Element | null {
  if (countdownSummary.length === 0) {
    return null;
  }
  return (
    <div className="border-t border-slate-300 pt-3.5" aria-label="Round convergence timeline">
      <h3 className="m-0 mb-1 text-[0.95rem] font-bold">Round Timeline</h3>
      <p className="m-0 mb-2.5 text-sm font-semibold text-slate-900">{countdownSummary}</p>
      <ol className="m-0 flex list-none flex-wrap gap-2.5 p-0">
        {roundTraces.map((trace) => (
          <li
            key={trace.round}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-[0.82rem]"
          >
            <span className="font-bold">Round {trace.round}</span>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold ${trace.blockingCount === 0 ? "border-emerald-300 bg-emerald-100 text-emerald-800" : "border-red-300 bg-red-100 text-red-800"}`}
            >
              {trace.blockingCount === 0 ? (
                <CheckCircle2 size={13} aria-hidden="true" />
              ) : (
                <AlertTriangle size={13} aria-hidden="true" />
              )}
              <span>{trace.blockingCount} blocking</span>
            </span>
            <span className="text-slate-600">
              {trace.warningCount} warning{trace.warningCount === 1 ? "" : "s"}
              {trace.firewallDroppedCount > 0
                ? ` · ${String(trace.firewallDroppedCount)} dropped`
                : ""}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function WarRoomBanners({
  fallbackActive,
  fallbackReason,
  errorMessage,
}: Readonly<{
  fallbackActive: boolean;
  fallbackReason: string;
  errorMessage: string | null;
}>): React.JSX.Element {
  return (
    <>
      {fallbackActive ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-100 px-4 py-3 text-amber-900"
        >
          <AlertTriangle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div>
            <strong>Track A Fallback Active</strong>
            <p className="mt-0.5 mb-0 text-sm">{fallbackReason}</p>
          </div>
        </div>
      ) : null}
      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-red-900"
        >
          <XCircle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div>
            <strong>Planning Request Failed</strong>
            <p className="mt-0.5 mb-0 text-sm">{errorMessage}</p>
          </div>
        </div>
      ) : null}
    </>
  );
}
