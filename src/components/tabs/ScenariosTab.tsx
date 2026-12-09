"use client";

import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type { ScenarioReport, ScenarioStatus } from "../../lib/core/scenarios";
import { formatDisplayDate, formatInr } from "../../lib/export/format";

export interface ScenariosTabProps {
  isActive: boolean;
  scenarios: ScenarioReport[];
}

function getScenarioBadgeMeta(status: ScenarioStatus): {
  className: string;
  label: string;
  icon: React.JSX.Element;
} {
  switch (status) {
    case "resilient":
      return {
        className:
          "inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800 whitespace-nowrap",
        label: "Resilient",
        icon: <CheckCircle2 size={14} aria-hidden="true" />,
      };
    case "at_risk":
      return {
        className:
          "inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800 whitespace-nowrap",
        label: "At Risk",
        icon: <AlertTriangle size={14} aria-hidden="true" />,
      };
    case "breaks":
      return {
        className:
          "inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800 whitespace-nowrap",
        label: "Breaks",
        icon: <XCircle size={14} aria-hidden="true" />,
      };
  }
}

function ScenarioViolationsList({
  scenario,
}: Readonly<{ scenario: ScenarioReport }>): React.JSX.Element {
  return (
    <div>
      <h5 className="m-0 mb-1.5 text-[0.84rem] font-bold text-slate-900">
        Newly Broken Rules ({scenario.newlyBrokenViolations.length})
      </h5>
      {scenario.newlyBrokenViolations.length === 0 ? (
        <p className="m-0 text-[0.84rem] font-semibold text-emerald-800">
          Plan absorbs this shock without breaking additional rules.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {scenario.newlyBrokenViolations.map((v) => (
            <li
              key={v.id}
              className="rounded-md border border-red-300 bg-white px-2.5 py-2 text-[0.82rem]"
            >
              <div className="flex items-center justify-between gap-1.5">
                <code className="rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-900">
                  {v.rule}
                </code>
                <span
                  className={
                    v.severity === "blocking"
                      ? "inline-flex items-center rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800"
                      : "inline-flex items-center rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800"
                  }
                >
                  {v.severity}
                </span>
              </div>
              <p className="mt-1 mb-0">{v.message}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ScenarioCard({ scenario }: Readonly<{ scenario: ScenarioReport }>): React.JSX.Element {
  const badge = getScenarioBadgeMeta(scenario.status);
  return (
    <article className="flex flex-col gap-2.5 rounded-lg border border-slate-300 bg-slate-50 p-3.5">
      <div className="flex items-start justify-between gap-2">
        <h4 className="m-0 text-[0.95rem] font-bold text-slate-900">{scenario.label}</h4>
        <span className={badge.className}>
          {badge.icon}
          <span>{badge.label}</span>
        </span>
      </div>
      <dl className="m-0 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[0.82rem]">
        <div>
          <dt className="font-semibold text-slate-600">Guests</dt>
          <dd className="m-0 font-semibold">{scenario.mutatedInput.guestCount}</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-600">Budget</dt>
          <dd className="m-0 font-semibold">{formatInr(scenario.mutatedInput.budget)}</dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-600">Date</dt>
          <dd className="m-0 font-semibold">
            {formatDisplayDate(scenario.mutatedInput.eventDate)}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-600">Blocking Rules</dt>
          <dd className="m-0 font-semibold">
            {scenario.baselineBlockingCount} &rarr; {scenario.scenarioBlockingCount} (
            {scenario.stillPassingCount} rules passing)
          </dd>
        </div>
      </dl>
      <ScenarioViolationsList scenario={scenario} />
    </article>
  );
}

/**
 * Scenarios tab panel presenting zero-LLM deterministic what-if stress tests.
 */
export function ScenariosTab({
  isActive,
  scenarios,
}: Readonly<ScenariosTabProps>): React.JSX.Element {
  return (
    <div
      role="tabpanel"
      id="panel-scenarios"
      aria-labelledby="tab-scenarios"
      hidden={!isActive}
      className="tab-panel p-5"
    >
      <h3 className="m-0 mb-1 text-base font-bold text-slate-900">
        Zero-LLM What-If Stress Scenarios ({scenarios.length})
      </h3>
      <p className="m-0 mb-4 text-sm text-slate-600">
        Evaluated deterministically against your verified plan without any LLM calls.
      </p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(260px,1fr))] gap-3.5">
        {scenarios.map((scenario) => (
          <ScenarioCard key={scenario.id} scenario={scenario} />
        ))}
      </div>
    </div>
  );
}
