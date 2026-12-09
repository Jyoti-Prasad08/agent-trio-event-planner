"use client";

import { useMemo } from "react";
import { AlertTriangle, MapPin, User } from "lucide-react";
import type { ScheduleItem, Violation } from "../../lib/core/schemas";
import { formatTime12h } from "../../lib/export/format";
import { handleInspectKeyDown } from "./tabTypes";

export interface ScheduleTabProps {
  isActive: boolean;
  schedule: ScheduleItem[];
  selectedItemId: string | null;
  violationsByItemId: ReadonlyMap<string, Violation[]>;
  onSelectItem: (itemId: string) => void;
}

function ScheduleRowHeader({
  item,
  issueCount,
}: Readonly<{ item: ScheduleItem; issueCount: number }>): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-baseline gap-1.5 text-sm">
        <strong>
          {formatTime12h(item.startTime)} &ndash; {formatTime12h(item.endTime)}
        </strong>
        <span className="text-xs text-slate-600">
          ({item.startTime}&ndash;{item.endTime})
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-800">
          {item.category}
        </span>
        {issueCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">
            <AlertTriangle size={13} aria-hidden="true" />
            <span>{issueCount} issue(s)</span>
          </span>
        ) : null}
      </div>
    </div>
  );
}

function ScheduleBlockRow({
  item,
  isSelected,
  itemViolations,
  onSelectItem,
}: Readonly<{
  item: ScheduleItem;
  isSelected: boolean;
  itemViolations: Violation[];
  onSelectItem: (itemId: string) => void;
}>): React.JSX.Element {
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          onSelectItem(item.id);
        }}
        onKeyDown={(e) => {
          handleInspectKeyDown(e, item.id, onSelectItem);
        }}
        aria-pressed={isSelected}
        className={`flex min-h-[44px] w-full cursor-pointer flex-col gap-1.5 rounded-lg border px-4 py-3 text-left text-slate-900 transition-colors ${
          isSelected
            ? "border-blue-700 bg-blue-50 ring-2 ring-blue-700"
            : "border-slate-300 bg-white hover:border-blue-700 hover:bg-blue-50"
        }`}
      >
        <ScheduleRowHeader item={item} issueCount={itemViolations.length} />
        <div className="text-[0.975rem] font-bold">{item.title}</div>
        <div className="flex flex-wrap gap-3.5 text-[0.825rem] text-slate-600">
          <span className="inline-flex items-center gap-1">
            <User size={13} aria-hidden="true" /> {item.owner}
          </span>
          <span className="inline-flex items-center gap-1">
            <MapPin size={13} aria-hidden="true" /> {item.location}
          </span>
        </div>
        {item.note ? <p className="m-0 text-[0.85rem] text-slate-600">{item.note}</p> : null}
      </button>
    </li>
  );
}

/**
 * Schedule tab panel displaying time-sorted event blocks with rule provenance hooks.
 */
export function ScheduleTab({
  isActive,
  schedule,
  selectedItemId,
  violationsByItemId,
  onSelectItem,
}: Readonly<ScheduleTabProps>): React.JSX.Element {
  const sortedSchedule = useMemo(
    () =>
      [...schedule].sort((a, b) => {
        if (a.startTime !== b.startTime) {
          return a.startTime.localeCompare(b.startTime);
        }
        return a.endTime !== b.endTime
          ? a.endTime.localeCompare(b.endTime)
          : a.id.localeCompare(b.id);
      }),
    [schedule]
  );

  return (
    <div
      role="tabpanel"
      id="panel-schedule"
      aria-labelledby="tab-schedule"
      hidden={!isActive}
      className="tab-panel p-5"
    >
      <h3 className="m-0 mb-1 text-base font-bold text-slate-900">
        Schedule ({sortedSchedule.length} blocks)
      </h3>
      <p className="no-print m-0 mb-4 text-sm text-slate-600">
        Click any schedule block or press Enter/Space to inspect rule provenance.
      </p>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {sortedSchedule.map((item) => (
          <ScheduleBlockRow
            key={item.id}
            item={item}
            isSelected={selectedItemId === item.id}
            itemViolations={violationsByItemId.get(item.id) ?? []}
            onSelectItem={onSelectItem}
          />
        ))}
      </ul>
    </div>
  );
}
