"use client";

import { AlertTriangle } from "lucide-react";
import type { ChecklistItem, ChecklistPhase, Violation } from "../../lib/core/schemas";
import { formatDueOffset, handleInspectKeyDown } from "./tabTypes";

export interface ChecklistTabProps {
  isActive: boolean;
  checklist: ChecklistItem[];
  selectedItemId: string | null;
  checkedChecklistIds: ReadonlySet<string>;
  violationsByItemId: ReadonlyMap<string, Violation[]>;
  onSelectItem: (itemId: string) => void;
  onToggleChecklistItem: (itemId: string) => void;
}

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

function ChecklistRowDetails({
  item,
  isChecked,
  issueCount,
}: Readonly<{
  item: ChecklistItem;
  isChecked: boolean;
  issueCount: number;
}>): React.JSX.Element {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={`text-[0.975rem] font-bold ${isChecked ? "text-slate-600 line-through" : ""}`}
        >
          {item.task}
        </span>
        {issueCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{issueCount} issue(s)</span>
          </span>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-3.5 text-[0.825rem] text-slate-600">
        <span>Owner: {item.owner}</span>
        <span>Due: {formatDueOffset(item.dueOffsetDays)}</span>
        <span>Lead: {item.leadTimeDays}d</span>
        {item.dependsOn.length > 0 ? <span>Deps: {item.dependsOn.join(", ")}</span> : null}
      </div>
      {item.note ? <p className="m-0 text-[0.85rem] text-slate-600">{item.note}</p> : null}
    </>
  );
}

function ChecklistTaskRow({
  item,
  isChecked,
  isSelected,
  itemViolations,
  onSelectItem,
  onToggleChecklistItem,
}: Readonly<{
  item: ChecklistItem;
  isChecked: boolean;
  isSelected: boolean;
  itemViolations: Violation[];
  onSelectItem: (itemId: string) => void;
  onToggleChecklistItem: (itemId: string) => void;
}>): React.JSX.Element {
  return (
    <li className="flex items-stretch gap-2">
      <div className="flex min-h-[44px] min-w-[44px] items-center justify-center">
        <input
          type="checkbox"
          id={`chk-box-${item.id}`}
          checked={isChecked}
          onChange={() => {
            onToggleChecklistItem(item.id);
          }}
          aria-label={`Mark "${item.task}" complete`}
          className="h-5 w-5 cursor-pointer accent-blue-700"
        />
      </div>
      <button
        type="button"
        onClick={() => {
          onSelectItem(item.id);
        }}
        onKeyDown={(e) => {
          handleInspectKeyDown(e, item.id, onSelectItem);
        }}
        aria-pressed={isSelected}
        className={`flex min-h-[44px] flex-1 cursor-pointer flex-col gap-1 rounded-lg border px-3.5 py-2.5 text-left text-slate-900 transition-colors ${
          isSelected
            ? "border-blue-700 bg-blue-50 ring-2 ring-blue-700"
            : "border-slate-300 bg-white hover:border-blue-700 hover:bg-blue-50"
        }`}
      >
        <ChecklistRowDetails item={item} isChecked={isChecked} issueCount={itemViolations.length} />
      </button>
    </li>
  );
}

/**
 * Checklist tab panel grouping tasks by execution phase with interactive checkoffs.
 */
export function ChecklistTab({
  isActive,
  checklist,
  selectedItemId,
  checkedChecklistIds,
  violationsByItemId,
  onSelectItem,
  onToggleChecklistItem,
}: Readonly<ChecklistTabProps>): React.JSX.Element {
  return (
    <div
      role="tabpanel"
      id="panel-checklist"
      aria-labelledby="tab-checklist"
      hidden={!isActive}
      className="tab-panel p-5"
    >
      <h3 className="m-0 mb-3 text-base font-bold text-slate-900">
        Operational Checklist ({checkedChecklistIds.size}/{checklist.length} done)
      </h3>
      <div className="flex flex-col gap-4.5">
        {PHASE_ORDER.map((phase) => {
          const phaseItems = checklist.filter((c) => c.phase === phase);
          if (phaseItems.length === 0) {
            return null;
          }
          return (
            <section key={phase} aria-label={PHASE_TITLES[phase]}>
              <h4 className="m-0 mb-2 border-b border-slate-300 pb-1 text-[0.95rem] font-bold text-slate-900">
                {PHASE_TITLES[phase]}
              </h4>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {phaseItems.map((item) => (
                  <ChecklistTaskRow
                    key={item.id}
                    item={item}
                    isChecked={checkedChecklistIds.has(item.id)}
                    isSelected={selectedItemId === item.id}
                    itemViolations={violationsByItemId.get(item.id) ?? []}
                    onSelectItem={onSelectItem}
                    onToggleChecklistItem={onToggleChecklistItem}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
