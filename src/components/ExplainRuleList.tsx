"use client";

import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type {
  ItemExplanation,
  SatisfiedRuleSummary,
  ViolatedRuleSummary,
} from "../lib/core/explain";

function ViolatedRulesSection({
  violatedRules,
}: Readonly<{
  violatedRules: ViolatedRuleSummary[];
}>): React.JSX.Element {
  return (
    <section aria-label="Violated rules" className="mt-3">
      <h5 className="m-0 mb-2 text-[0.86rem] font-bold text-slate-900">
        Violated Rules ({violatedRules.length})
      </h5>
      {violatedRules.length === 0 ? (
        <p className="m-0 inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-emerald-800">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>No rule violations on this item.</span>
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {violatedRules.map((violation, index) => (
            <li
              key={`${violation.rule}-${String(index)}`}
              className="rounded-lg border border-red-300 bg-red-50/40 p-2.5 text-[0.84rem]"
            >
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold ${
                    violation.severity === "blocking"
                      ? "border-red-300 bg-red-100 text-red-800"
                      : "border-amber-300 bg-amber-100 text-amber-800"
                  }`}
                >
                  {violation.severity === "blocking" ? (
                    <XCircle size={13} aria-hidden="true" />
                  ) : (
                    <AlertTriangle size={13} aria-hidden="true" />
                  )}
                  <span>{violation.severity}</span>
                </span>
                <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                  {violation.rule}
                </code>
                <span className="text-xs text-slate-600">Source: {violation.source}</span>
              </div>
              <p className="m-0">{violation.message}</p>
              {violation.suggestedFix ? (
                <p className="mt-1.5 mb-0 text-[0.82rem] text-slate-600">
                  <strong>Suggested fix:</strong> {violation.suggestedFix}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SatisfiedRulesSection({
  satisfiedRules,
}: Readonly<{
  satisfiedRules: SatisfiedRuleSummary[];
}>): React.JSX.Element {
  return (
    <section aria-label="Satisfied rules" className="mt-3">
      <h5 className="m-0 mb-2 text-[0.86rem] font-bold text-slate-900">
        Satisfied Rules ({satisfiedRules.length})
      </h5>
      {satisfiedRules.length === 0 ? (
        <p className="m-0 text-[0.85rem] text-slate-600">
          No item-specific satisfied checks recorded.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {satisfiedRules.map((satisfied) => (
            <li
              key={satisfied.rule}
              className="rounded-lg border border-emerald-300 bg-emerald-50/40 p-2.5 text-[0.84rem]"
            >
              <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
                  <CheckCircle2 size={13} aria-hidden="true" />
                  <span>Passed</span>
                </span>
                <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                  {satisfied.rule}
                </code>
              </div>
              <p className="m-0">{satisfied.reason}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Renders the explained item metadata plus violated and satisfied rule lists. */
export function ExplainRuleList({
  explanation,
}: Readonly<{ explanation: ItemExplanation }>): React.JSX.Element {
  return (
    <div>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="inline-flex items-center rounded-full border border-blue-300 bg-blue-100 px-2 py-0.5 text-xs font-bold text-blue-800">
          {explanation.itemType.toUpperCase()}
        </span>
        <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
          {explanation.itemId}
        </code>
      </div>
      <h4 className="m-0 mb-3 text-base font-bold">{explanation.title}</h4>
      <ViolatedRulesSection violatedRules={explanation.violatedRules} />
      <SatisfiedRulesSection satisfiedRules={explanation.satisfiedRules} />
    </div>
  );
}
