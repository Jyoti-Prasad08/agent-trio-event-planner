"use client";

import { CheckCircle2, XCircle } from "lucide-react";
import type { PlanResult } from "../../lib/core/schemas";
import { AgentMark } from "../AgentMark";

export interface AuditTrailTabProps {
  isActive: boolean;
  result: PlanResult;
}

function UnresolvedSection({ result }: Readonly<{ result: PlanResult }>): React.JSX.Element | null {
  if (result.unresolved.length === 0) {
    return null;
  }
  return (
    <section aria-label="Unresolved Violations" className="mt-4.5">
      <h4 className="m-0 mb-2 text-[0.95rem] font-bold text-slate-900">Unresolved Violations</h4>
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {result.unresolved.map((v) => (
          <li key={v.id} className="rounded-lg border border-red-300 bg-red-50/40 p-2.5 text-sm">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">
                <XCircle size={13} aria-hidden="true" />
                <span>{v.severity}</span>
              </span>
              <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                {v.rule}
              </code>
              <span className="text-xs text-slate-600">
                Step: {v.targetStepId} · Source: {v.source}
              </span>
            </div>
            <p className="m-0">{v.message}</p>
            {v.suggestedFix ? (
              <p className="mt-1 mb-0 text-[0.82rem] text-slate-600">
                <strong>Suggested fix:</strong> {v.suggestedFix}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

const TRACE_HEADERS = [
  "Round",
  "Deterministic",
  "LLM Findings",
  "Firewall Dropped",
  "Blocking / Warnings",
  "Reworked Step IDs",
  "Latency",
] as const;

const DAG_HEADERS = ["Step ID", "Title", "Agent", "Deliverable", "Priority", "Depends On"] as const;

function RoundTraceTable({ result }: Readonly<{ result: PlanResult }>): React.JSX.Element {
  return (
    <section aria-label="Per-round trace table" className="mt-4.5">
      <h4 className="m-0 mb-2 text-[0.95rem] font-bold text-slate-900">Per-Round Trace</h4>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[0.85rem]">
          <thead>
            <tr className="bg-slate-100 font-bold">
              {TRACE_HEADERS.map((h) => (
                <th key={h} scope="col" className="border border-slate-300 px-2.5 py-2 text-left">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.roundTraces.map((t) => (
              <tr key={t.round}>
                <td className="border border-slate-300 px-2.5 py-2">Round {t.round}</td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {t.deterministicViolationCount}
                </td>
                <td className="border border-slate-300 px-2.5 py-2">{t.llmFindingCount}</td>
                <td className="border border-slate-300 px-2.5 py-2">{t.firewallDroppedCount}</td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {t.blockingCount} blocking / {t.warningCount} warning
                </td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {t.reworkedStepIds.length > 0 ? t.reworkedStepIds.join(", ") : "None"}
                </td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {Math.round(t.durationMs)} ms
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DagStepsTable({ result }: Readonly<{ result: PlanResult }>): React.JSX.Element {
  return (
    <section aria-label="Mastermind DAG steps" className="mt-4.5">
      <h4 className="m-0 mb-2 text-[0.95rem] font-bold text-slate-900">
        Mastermind DAG Steps ({result.taskGraph.steps.length})
      </h4>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[0.85rem]">
          <thead>
            <tr className="bg-slate-100 font-bold">
              {DAG_HEADERS.map((h) => (
                <th key={h} scope="col" className="border border-slate-300 px-2.5 py-2 text-left">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {result.taskGraph.steps.map((step) => (
              <tr key={step.id}>
                <td className="border border-slate-300 px-2.5 py-2">
                  <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
                    {step.id}
                  </code>
                </td>
                <td className="border border-slate-300 px-2.5 py-2">{step.title}</td>
                <td className="border border-slate-300 px-2.5 py-2">
                  <span className="inline-flex items-center gap-1.5">
                    <AgentMark agent={step.assignedTo} size={14} />
                    <span>{step.assignedTo}</span>
                  </span>
                </td>
                <td className="border border-slate-300 px-2.5 py-2">{step.deliverable}</td>
                <td className="border border-slate-300 px-2.5 py-2">{step.priority}</td>
                <td className="border border-slate-300 px-2.5 py-2">
                  {step.dependsOn.length > 0 ? step.dependsOn.join(", ") : "Root"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/**
 * Audit Trail tab panel showing convergence status, round traces, and Mastermind DAG steps.
 */
export function AuditTrailTab({
  isActive,
  result,
}: Readonly<AuditTrailTabProps>): React.JSX.Element {
  const hasUnresolved = !result.converged || result.unresolved.length > 0;
  return (
    <div
      role="tabpanel"
      id="panel-audit"
      aria-labelledby="tab-audit"
      hidden={!isActive}
      className="tab-panel p-5"
    >
      <h3 className="m-0 mb-3 text-base font-bold text-slate-900">
        Audit Trail &amp; Verification Trace
      </h3>
      {hasUnresolved ? (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-red-800"
        >
          <XCircle size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div>
            <strong>Unresolved Violations ({result.unresolved.length})</strong>
            <p className="mt-0.5 mb-0 text-sm">
              The loop ended before all blocking issues were resolved. Review and address these
              manually before execution.
            </p>
          </div>
        </div>
      ) : (
        <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-emerald-300 bg-emerald-100 px-4 py-3 text-emerald-800">
          <CheckCircle2 size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <div>
            <strong>Plan Converged (0 Unresolved Blocking Violations)</strong>
            <p className="mt-0.5 mb-0 text-sm">
              Completed in {result.roundTraces.length} round(s) (
              {Math.round(result.totalDurationMs)} ms).
            </p>
          </div>
        </div>
      )}
      <UnresolvedSection result={result} />
      <RoundTraceTable result={result} />
      <DagStepsTable result={result} />
    </div>
  );
}
