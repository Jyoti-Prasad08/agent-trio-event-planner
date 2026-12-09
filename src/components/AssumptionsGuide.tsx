"use client";

import { BookOpen, ChevronDown } from "lucide-react";
import {
  ARCHETYPE_DISPLAY_LABELS,
  ARCHETYPE_PER_GUEST_MIN_INR,
  CONTINGENCY_MIN_PCT,
  CONTINGENCY_TARGET_PCT,
  LARGE_EVENT_GUEST_THRESHOLD,
  MAX_CHECKLIST_DUE_OFFSET_DAYS,
  MIN_BUFFER_MINUTES,
  SCHEDULE_MAX_TIME_LABEL,
  SCHEDULE_MIN_TIME_LABEL,
  ULTRA_TIGHT_PER_GUEST_INR,
  URGENT_TIMELINE_DAYS,
} from "../lib/core/rulesCatalog";
import type { Archetype } from "../lib/core/schemas";
import { formatInr } from "../lib/export/format";

const ARCHETYPE_ORDER: readonly Archetype[] = [
  "community",
  "fest",
  "workshop",
  "birthday",
  "corporate",
  "wedding",
];

function ArchetypeFloorsList(): React.JSX.Element {
  return (
    <div>
      <h3 className="m-0 mb-2 text-sm font-bold text-slate-900">
        Per-Guest Archetype Floors (INR)
      </h3>
      <ul className="m-0 list-none space-y-1 p-0">
        {ARCHETYPE_ORDER.map((archetype) => (
          <li
            key={archetype}
            className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <span>{ARCHETYPE_DISPLAY_LABELS[archetype]}</span>
            <strong className="font-semibold text-slate-900 tabular-nums">
              {formatInr(ARCHETYPE_PER_GUEST_MIN_INR[archetype])}/guest
            </strong>
          </li>
        ))}
      </ul>
      <p className="mt-2 mb-0 text-xs text-slate-600">
        Below {formatInr(ULTRA_TIGHT_PER_GUEST_INR)}/guest requires explicit zero-cost, in-kind,
        sponsor, or BYO checklist mitigations.
      </p>
    </div>
  );
}

function VerifierRulesSummary(): React.JSX.Element {
  return (
    <div>
      <h3 className="m-0 mb-2 text-sm font-bold text-slate-900">
        Deterministic Safety &amp; Schedule Rules
      </h3>
      <ul className="m-0 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-slate-700">
        <li>
          <strong>Contingency Reserve:</strong> {CONTINGENCY_TARGET_PCT}% recommended target (
          {CONTINGENCY_MIN_PCT}% hard minimum).
        </li>
        <li>
          <strong>Schedule Window:</strong> {SCHEDULE_MIN_TIME_LABEL}
          &ndash;{SCHEDULE_MAX_TIME_LABEL} with zero overlaps, pre-event setup first, and &ge;{" "}
          {MIN_BUFFER_MINUTES}-minute buffers.
        </li>
        <li>
          <strong>Large Crowd Safety:</strong> &ge; {LARGE_EVENT_GUEST_THRESHOLD} guests require
          crowd marshals, venue permits/NOC, and non-zero transition buffers.
        </li>
        <li>
          <strong>Venue &amp; Baseline Safety:</strong> Outdoor/hybrid venues require weather
          backup; all events require first-aid and AV readiness.
        </li>
        <li>
          <strong>Timeline Bounds:</strong> Post-event offsets capped at T+
          {MAX_CHECKLIST_DUE_OFFSET_DAYS}d; &lt; {URGENT_TIMELINE_DAYS}-day events trigger expedited
          lead-time compression.
        </li>
      </ul>
    </div>
  );
}

/**
 * Collapsible Assumptions & Budget Guide powered directly by src/lib/core/rulesCatalog.ts
 * so UI documentation and deterministic verifier rules never drift.
 */
export function AssumptionsGuide(): React.JSX.Element {
  return (
    <details className="no-print rounded-[10px] border border-slate-300 bg-white p-4 shadow-xs">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 text-sm font-semibold text-slate-900">
        <span className="inline-flex items-center gap-2">
          <BookOpen size={16} aria-hidden="true" className="text-blue-700" />
          <span>Assumptions &amp; Budget Guide</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className="text-slate-600" />
      </summary>

      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-200 pt-4 text-sm text-slate-700 md:grid-cols-2">
        <ArchetypeFloorsList />
        <VerifierRulesSummary />
      </div>
    </details>
  );
}
