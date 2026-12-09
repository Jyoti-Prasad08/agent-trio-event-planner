"use client";

import { useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileSearch,
  FlaskConical,
  IndianRupee,
  MapPin,
  ShieldAlert,
  User,
  XCircle,
} from "lucide-react";
import { runWhatIfScenarios, type ScenarioStatus } from "../lib/core/scenarios";
import type {
  ChecklistPhase,
  PlanResult,
  Violation,
} from "../lib/core/schemas";
import {
  formatDisplayDate,
  formatInr,
  formatTime12h,
} from "../lib/export/format";

export type PlanTabId =
  | "schedule"
  | "budget"
  | "checklist"
  | "audit"
  | "scenarios";

export interface PlanTabsProps {
  result: PlanResult;
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
  checkedChecklistIds: ReadonlySet<string>;
  onToggleChecklistItem: (itemId: string) => void;
}

interface TabSpec {
  id: PlanTabId;
  label: string;
  icon: React.JSX.Element;
}

const TABS: readonly TabSpec[] = [
  {
    id: "schedule",
    label: "Schedule",
    icon: <CalendarClock size={16} aria-hidden="true" />,
  },
  {
    id: "budget",
    label: "Budget",
    icon: <IndianRupee size={16} aria-hidden="true" />,
  },
  {
    id: "checklist",
    label: "Checklist",
    icon: <ClipboardCheck size={16} aria-hidden="true" />,
  },
  {
    id: "audit",
    label: "Audit Trail",
    icon: <FileSearch size={16} aria-hidden="true" />,
  },
  {
    id: "scenarios",
    label: "Scenarios",
    icon: <FlaskConical size={16} aria-hidden="true" />,
  },
];

const PHASE_ORDER: readonly ChecklistPhase[] = [
  "pre-event",
  "day-before",
  "event-day",
  "post-event",
];

const PHASE_TITLES: Readonly<Record<ChecklistPhase, string>> = {
  "pre-event": "Pre-Event Preparation",
  "day-before": "Day Before",
  "event-day": "Event Day",
  "post-event": "Post-Event Wrap-Up",
};

const CONTINGENCY_REGEX = /contingency|reserve|buffer/i;

function formatDueOffset(days: number): string {
  if (days === 0) {
    return "Event day (T+0d)";
  }
  return days < 0 ? `T${days}d` : `T+${days}d`;
}

function getScenarioBadgeMeta(status: ScenarioStatus): {
  className: string;
  label: string;
  icon: React.JSX.Element;
} {
  switch (status) {
    case "resilient":
      return {
        className: "badge badge-success",
        label: "Resilient",
        icon: <CheckCircle2 size={14} aria-hidden="true" />,
      };
    case "at_risk":
      return {
        className: "badge badge-warning",
        label: "At Risk",
        icon: <AlertTriangle size={14} aria-hidden="true" />,
      };
    case "breaks":
    default:
      return {
        className: "badge badge-danger",
        label: "Breaks",
        icon: <XCircle size={14} aria-hidden="true" />,
      };
  }
}

function handleInspectKeyDown(
  event: React.KeyboardEvent<HTMLButtonElement>,
  itemId: string,
  onSelectItem: (itemId: string) => void
): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onSelectItem(itemId);
  }
}

/**
 * Accessible WAI-ARIA 5-tab interface presenting Schedule, Budget, Checklist,
 * Audit Trail, and zero-LLM What-If Scenarios with keyboard navigation and Explain hooks.
 */
export function PlanTabs({
  result,
  selectedItemId,
  onSelectItem,
  checkedChecklistIds,
  onToggleChecklistItem,
}: PlanTabsProps): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<PlanTabId>("schedule");
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const violationsByItemId = useMemo(() => {
    const map = new Map<string, Violation[]>();
    for (const violation of result.violations) {
      for (const itemId of violation.itemIds) {
        const list = map.get(itemId);
        if (list) {
          list.push(violation);
        } else {
          map.set(itemId, [violation]);
        }
      }
    }
    return map;
  }, [result.violations]);

  const sortedSchedule = useMemo(
    () =>
      [...result.plan.schedule].sort((a, b) => {
        if (a.startTime !== b.startTime) {
          return a.startTime.localeCompare(b.startTime);
        }
        if (a.endTime !== b.endTime) {
          return a.endTime.localeCompare(b.endTime);
        }
        return a.id.localeCompare(b.id);
      }),
    [result.plan.schedule]
  );

  const budgetSummary = useMemo(() => {
    const totalAllocated = result.plan.budget.reduce(
      (sum, b) => sum + b.allocated,
      0
    );
    const contingencyTotal = result.plan.budget
      .filter(
        (b) => CONTINGENCY_REGEX.test(b.category) || CONTINGENCY_REGEX.test(b.id)
      )
      .reduce((sum, b) => sum + b.allocated, 0);
    const perGuest =
      result.input.guestCount > 0
        ? result.input.budget / result.input.guestCount
        : 0;
    const utilizationPct =
      result.input.budget > 0
        ? Math.min(100, Math.round((totalAllocated / result.input.budget) * 100))
        : 0;
    return {
      totalAllocated,
      remaining: result.input.budget - totalAllocated,
      contingencyTotal,
      contingencyPct:
        result.input.budget > 0
          ? ((contingencyTotal / result.input.budget) * 100).toFixed(1)
          : "0.0",
      perGuest,
      utilizationPct,
    };
  }, [result.input.budget, result.input.guestCount, result.plan.budget]);

  const scenarios = useMemo(
    () =>
      runWhatIfScenarios(
        result.input,
        result.plan,
        result.taskGraph,
        result.today
      ),
    [result.input, result.plan, result.taskGraph, result.today]
  );

  const handleTabKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number
  ): void => {
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight") {
      nextIndex = (index + 1) % TABS.length;
    } else if (event.key === "ArrowLeft") {
      nextIndex = (index - 1 + TABS.length) % TABS.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = TABS.length - 1;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      const targetTab = TABS[nextIndex];
      if (targetTab) {
        setActiveTab(targetTab.id);
        tabRefs.current[nextIndex]?.focus();
      }
    }
  };

  return (
    <div className="card plan-tabs-card">
      <div
        role="tablist"
        aria-label="Event plan deliverables"
        className="tablist no-print"
      >
        {TABS.map((tab, index) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[index] = el;
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              aria-controls={`panel-${tab.id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`tab-button${isSelected ? " tab-button-active" : ""}`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. Schedule Tab Panel */}
      <div
        role="tabpanel"
        id="panel-schedule"
        aria-labelledby="tab-schedule"
        tabIndex={0}
        hidden={activeTab !== "schedule"}
        className="tab-panel"
      >
        <h3 className="panel-heading">
          Schedule ({sortedSchedule.length} blocks)
        </h3>
        <p className="panel-hint no-print">
          Click any schedule block or press Enter/Space to inspect rule provenance.
        </p>
        <ul className="item-list">
          {sortedSchedule.map((item) => {
            const isSelected = selectedItemId === item.id;
            const itemViolations = violationsByItemId.get(item.id) ?? [];
            return (
              <li key={item.id} className="item-list-entry">
                <button
                  type="button"
                  onClick={() => onSelectItem(item.id)}
                  onKeyDown={(e) => handleInspectKeyDown(e, item.id, onSelectItem)}
                  aria-pressed={isSelected}
                  className={`item-card-button${isSelected ? " item-card-selected" : ""}`}
                >
                  <div className="item-card-top">
                    <div className="item-time">
                      <strong>
                        {formatTime12h(item.startTime)} &ndash;{" "}
                        {formatTime12h(item.endTime)}
                      </strong>
                      <span className="time-24h">
                        ({item.startTime}&ndash;{item.endTime})
                      </span>
                    </div>
                    <div className="item-badges">
                      <span className="badge badge-neutral">
                        <span>{item.category}</span>
                      </span>
                      {itemViolations.length > 0 ? (
                        <span className="badge badge-danger">
                          <AlertTriangle size={13} aria-hidden="true" />
                          <span>{itemViolations.length} issue(s)</span>
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="item-title">{item.title}</div>
                  <div className="item-meta">
                    <span>
                      <User size={13} aria-hidden="true" /> {item.owner}
                    </span>
                    <span>
                      <MapPin size={13} aria-hidden="true" /> {item.location}
                    </span>
                  </div>
                  {item.note ? <p className="item-note">{item.note}</p> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 2. Budget Tab Panel */}
      <div
        role="tabpanel"
        id="panel-budget"
        aria-labelledby="tab-budget"
        tabIndex={0}
        hidden={activeTab !== "budget"}
        className="tab-panel"
      >
        <h3 className="panel-heading">Budget Breakdown (INR)</h3>
        <div className="budget-metrics-grid">
          <div className="metric-box">
            <span className="metric-label">Total Cap</span>
            <strong className="metric-value">
              {formatInr(result.input.budget)}
            </strong>
          </div>
          <div className="metric-box">
            <span className="metric-label">Total Allocated</span>
            <strong className="metric-value">
              {formatInr(budgetSummary.totalAllocated)}
            </strong>
          </div>
          <div className="metric-box">
            <span className="metric-label">Contingency Reserve</span>
            <strong className="metric-value">
              {formatInr(budgetSummary.contingencyTotal)} (
              {budgetSummary.contingencyPct}%)
            </strong>
          </div>
          <div className="metric-box">
            <span className="metric-label">Per-Guest Cost</span>
            <strong className="metric-value">
              {formatInr(budgetSummary.perGuest, 2)}
            </strong>
          </div>
        </div>

        <div className="progress-block">
          <div className="progress-labels">
            <span>Cap Utilization ({budgetSummary.utilizationPct}%)</span>
            <span>
              Remaining: {formatInr(Math.max(0, budgetSummary.remaining))}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Budget allocation progress"
            aria-valuenow={budgetSummary.totalAllocated}
            aria-valuemin={0}
            aria-valuemax={result.input.budget}
            className="progress-track"
          >
            <div
              className="progress-fill"
              style={{ width: `${budgetSummary.utilizationPct}%` }}
            />
          </div>
        </div>

        <ul className="item-list">
          {result.plan.budget.map((item) => {
            const isSelected = selectedItemId === item.id;
            const isContingency =
              CONTINGENCY_REGEX.test(item.category) ||
              CONTINGENCY_REGEX.test(item.id);
            const itemViolations = violationsByItemId.get(item.id) ?? [];
            const sharePct =
              result.input.budget > 0
                ? ((item.allocated / result.input.budget) * 100).toFixed(1)
                : "0.0";
            return (
              <li key={item.id} className="item-list-entry">
                <button
                  type="button"
                  onClick={() => onSelectItem(item.id)}
                  onKeyDown={(e) => handleInspectKeyDown(e, item.id, onSelectItem)}
                  aria-pressed={isSelected}
                  className={`item-card-button${isSelected ? " item-card-selected" : ""}${isContingency ? " item-card-contingency" : ""}`}
                >
                  <div className="item-card-top">
                    <div className="item-title-inline">
                      <strong>{item.category}</strong>
                      {isContingency ? (
                        <span className="badge badge-success">
                          <ShieldAlert size={13} aria-hidden="true" />
                          <span>Contingency Reserve</span>
                        </span>
                      ) : null}
                      {itemViolations.length > 0 ? (
                        <span className="badge badge-danger">
                          <AlertTriangle size={13} aria-hidden="true" />
                          <span>{itemViolations.length} issue(s)</span>
                        </span>
                      ) : null}
                    </div>
                    <div className="budget-amount">
                      <strong>{formatInr(item.allocated)}</strong>
                      <span className="budget-share">({sharePct}%)</span>
                    </div>
                  </div>
                  <p className="item-note">{item.rationale}</p>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {/* 3. Checklist Tab Panel */}
      <div
        role="tabpanel"
        id="panel-checklist"
        aria-labelledby="tab-checklist"
        tabIndex={0}
        hidden={activeTab !== "checklist"}
        className="tab-panel"
      >
        <div className="panel-heading-row">
          <h3 className="panel-heading">
            Operational Checklist ({checkedChecklistIds.size}/
            {result.plan.checklist.length} done)
          </h3>
        </div>

        <div className="checklist-phases">
          {PHASE_ORDER.map((phase) => {
            const phaseItems = result.plan.checklist.filter(
              (c) => c.phase === phase
            );
            if (phaseItems.length === 0) {
              return null;
            }
            return (
              <section
                key={phase}
                aria-label={PHASE_TITLES[phase]}
                className="checklist-phase-group"
              >
                <h4 className="phase-heading">{PHASE_TITLES[phase]}</h4>
                <ul className="checklist-list">
                  {phaseItems.map((item) => {
                    const isChecked = checkedChecklistIds.has(item.id);
                    const isSelected = selectedItemId === item.id;
                    const itemViolations = violationsByItemId.get(item.id) ?? [];
                    return (
                      <li key={item.id} className="checklist-row">
                        <div className="checklist-checkbox-wrap">
                          <input
                            type="checkbox"
                            id={`chk-box-${item.id}`}
                            checked={isChecked}
                            onChange={() => onToggleChecklistItem(item.id)}
                            aria-label={`Mark "${item.task}" complete`}
                            className="checklist-checkbox"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectItem(item.id)}
                          onKeyDown={(e) =>
                            handleInspectKeyDown(e, item.id, onSelectItem)
                          }
                          aria-pressed={isSelected}
                          className={`checklist-inspect-button${isSelected ? " item-card-selected" : ""}`}
                        >
                          <div className="item-card-top">
                            <span
                              className={`item-title${isChecked ? " task-done" : ""}`}
                            >
                              {item.task}
                            </span>
                            {itemViolations.length > 0 ? (
                              <span className="badge badge-danger">
                                <AlertTriangle size={13} aria-hidden="true" />
                                <span>{itemViolations.length} issue(s)</span>
                              </span>
                            ) : null}
                          </div>
                          <div className="item-meta">
                            <span>Owner: {item.owner}</span>
                            <span>Due: {formatDueOffset(item.dueOffsetDays)}</span>
                            <span>Lead: {item.leadTimeDays}d</span>
                            {item.dependsOn.length > 0 ? (
                              <span>Deps: {item.dependsOn.join(", ")}</span>
                            ) : null}
                          </div>
                          {item.note ? (
                            <p className="item-note">{item.note}</p>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      </div>

      {/* 4. Audit Trail Tab Panel */}
      <div
        role="tabpanel"
        id="panel-audit"
        aria-labelledby="tab-audit"
        tabIndex={0}
        hidden={activeTab !== "audit"}
        className="tab-panel"
      >
        <h3 className="panel-heading">Audit Trail &amp; Verification Trace</h3>

        {!result.converged || result.unresolved.length > 0 ? (
          <div role="alert" className="banner banner-danger audit-alert">
            <XCircle size={18} aria-hidden="true" />
            <div>
              <strong>
                Unresolved Violations ({result.unresolved.length})
              </strong>
              <p className="banner-detail">
                The loop ended before all blocking issues were resolved. Review
                and address these manually before execution.
              </p>
            </div>
          </div>
        ) : (
          <div className="banner banner-success audit-alert">
            <CheckCircle2 size={18} aria-hidden="true" />
            <div>
              <strong>Plan Converged (0 Unresolved Blocking Violations)</strong>
              <p className="banner-detail">
                Completed in {result.roundTraces.length} round(s) (
                {Math.round(result.totalDurationMs)} ms).
              </p>
            </div>
          </div>
        )}

        {result.unresolved.length > 0 ? (
          <section
            aria-label="Unresolved Violations"
            className="audit-subsection"
          >
            <h4 className="subsection-heading">Unresolved Violations</h4>
            <ul className="explain-rule-list">
              {result.unresolved.map((v) => (
                <li
                  key={v.id}
                  className="explain-rule-card explain-rule-violated"
                >
                  <div className="explain-rule-top">
                    <span className="badge badge-danger">
                      <XCircle size={13} aria-hidden="true" />
                      <span>{v.severity}</span>
                    </span>
                    <code className="code-pill">{v.rule}</code>
                    <span className="explain-source">
                      Step: {v.targetStepId} · Source: {v.source}
                    </span>
                  </div>
                  <p className="explain-rule-msg">{v.message}</p>
                  {v.suggestedFix ? (
                    <p className="explain-rule-fix">
                      <strong>Suggested fix:</strong> {v.suggestedFix}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section aria-label="Per-round trace table" className="audit-subsection">
          <h4 className="subsection-heading">Per-Round Trace</h4>
          <div className="table-scroll">
            <table className="audit-table">
              <thead>
                <tr>
                  <th scope="col">Round</th>
                  <th scope="col">Deterministic</th>
                  <th scope="col">LLM Findings</th>
                  <th scope="col">Firewall Dropped</th>
                  <th scope="col">Blocking / Warnings</th>
                  <th scope="col">Reworked Step IDs</th>
                  <th scope="col">Latency</th>
                </tr>
              </thead>
              <tbody>
                {result.roundTraces.map((trace) => (
                  <tr key={trace.round}>
                    <td>Round {trace.round}</td>
                    <td>{trace.deterministicViolationCount}</td>
                    <td>{trace.llmFindingCount}</td>
                    <td>{trace.firewallDroppedCount}</td>
                    <td>
                      {trace.blockingCount} blocking / {trace.warningCount}{" "}
                      warning
                    </td>
                    <td>
                      {trace.reworkedStepIds.length > 0
                        ? trace.reworkedStepIds.join(", ")
                        : "None"}
                    </td>
                    <td>{Math.round(trace.durationMs)} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-label="Mastermind DAG steps" className="audit-subsection">
          <h4 className="subsection-heading">
            Mastermind DAG Steps ({result.taskGraph.steps.length})
          </h4>
          <div className="table-scroll">
            <table className="audit-table">
              <thead>
                <tr>
                  <th scope="col">Step ID</th>
                  <th scope="col">Title</th>
                  <th scope="col">Agent</th>
                  <th scope="col">Deliverable</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Depends On</th>
                </tr>
              </thead>
              <tbody>
                {result.taskGraph.steps.map((step) => (
                  <tr key={step.id}>
                    <td>
                      <code className="code-pill">{step.id}</code>
                    </td>
                    <td>{step.title}</td>
                    <td>{step.assignedTo}</td>
                    <td>{step.deliverable}</td>
                    <td>{step.priority}</td>
                    <td>
                      {step.dependsOn.length > 0
                        ? step.dependsOn.join(", ")
                        : "Root"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* 5. Scenarios Tab Panel */}
      <div
        role="tabpanel"
        id="panel-scenarios"
        aria-labelledby="tab-scenarios"
        tabIndex={0}
        hidden={activeTab !== "scenarios"}
        className="tab-panel"
      >
        <h3 className="panel-heading">
          Zero-LLM What-If Stress Scenarios ({scenarios.length})
        </h3>
        <p className="panel-hint">
          Evaluated deterministically against your verified plan without any LLM
          calls.
        </p>

        <div className="scenarios-grid">
          {scenarios.map((scenario) => {
            const badge = getScenarioBadgeMeta(scenario.status);
            return (
              <article key={scenario.id} className="scenario-card">
                <div className="scenario-top">
                  <h4 className="scenario-title">{scenario.label}</h4>
                  <span className={badge.className}>
                    {badge.icon}
                    <span>{badge.label}</span>
                  </span>
                </div>

                <dl className="scenario-params">
                  <div>
                    <dt>Guests</dt>
                    <dd>{scenario.mutatedInput.guestCount}</dd>
                  </div>
                  <div>
                    <dt>Budget</dt>
                    <dd>{formatInr(scenario.mutatedInput.budget)}</dd>
                  </div>
                  <div>
                    <dt>Date</dt>
                    <dd>{formatDisplayDate(scenario.mutatedInput.eventDate)}</dd>
                  </div>
                  <div>
                    <dt>Blocking Rules</dt>
                    <dd>
                      {scenario.baselineBlockingCount} &rarr;{" "}
                      {scenario.scenarioBlockingCount} ({scenario.stillPassingCount}{" "}
                      rules passing)
                    </dd>
                  </div>
                </dl>

                <div className="scenario-breaks">
                  <h5 className="scenario-breaks-heading">
                    Newly Broken Rules ({scenario.newlyBrokenViolations.length})
                  </h5>
                  {scenario.newlyBrokenViolations.length === 0 ? (
                    <p className="scenario-ok">
                      Plan absorbs this shock without breaking additional rules.
                    </p>
                  ) : (
                    <ul className="scenario-violation-list">
                      {scenario.newlyBrokenViolations.map((v) => (
                        <li key={v.id} className="scenario-violation-item">
                          <div className="scenario-violation-head">
                            <code className="code-pill">{v.rule}</code>
                            <span
                              className={
                                v.severity === "blocking"
                                  ? "badge badge-danger"
                                  : "badge badge-warning"
                              }
                            >
                              <span>{v.severity}</span>
                            </span>
                          </div>
                          <p>{v.message}</p>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </div>
  );
}
