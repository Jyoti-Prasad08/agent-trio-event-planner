"use client";

import { Calendar, Download, FileText, Printer } from "lucide-react";
import type { PlanResult } from "../lib/core/schemas";
import { exportToICS, exportToMarkdown, triggerDownload } from "../lib/export/exportPlan";
import { formatDisplayDate, formatInr } from "../lib/export/format";
import { AssumptionsGuide } from "./AssumptionsGuide";
import { EventForm } from "./EventForm";
import { ExplainDrawer } from "./ExplainDrawer";
import { toSafeSlug } from "./plannerHelpers";
import { PlanTabs } from "./PlanTabs";
import { usePlannerController } from "./usePlannerController";
import { WarRoom } from "./WarRoom";

const CLIENT_STREAM_TIMEOUT_MS = 100_000;

export interface PlannerAppProps {
  defaultToday: string;
}

function ExportButtonsGroup({
  onExportMd,
  onExportIcs,
  onPrint,
}: Readonly<{
  onExportMd: () => void;
  onExportIcs: () => void;
  onPrint: () => void;
}>): React.JSX.Element {
  const btnCls =
    "inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-500 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100";
  return (
    <div className="no-print flex flex-wrap gap-2">
      <button type="button" onClick={onExportMd} className={btnCls}>
        <FileText size={16} aria-hidden="true" />
        <span>Export Markdown</span>
      </button>
      <button type="button" onClick={onExportIcs} className={btnCls}>
        <Download size={16} aria-hidden="true" />
        <span>Export .ics</span>
      </button>
      <button type="button" onClick={onPrint} className={btnCls}>
        <Printer size={16} aria-hidden="true" />
        <span>Print</span>
      </button>
    </div>
  );
}

function ResultsHeader({
  result,
  resultsHeadingRef,
  onExportMd,
  onExportIcs,
  onPrint,
}: Readonly<{
  result: PlanResult;
  resultsHeadingRef: React.Ref<HTMLHeadingElement>;
  onExportMd: () => void;
  onExportIcs: () => void;
  onPrint: () => void;
}>): React.JSX.Element {
  return (
    <div className="print-card flex flex-wrap items-center justify-between gap-4 rounded-[10px] border border-slate-300 bg-white p-5 shadow-xs">
      <div>
        <h2
          id="results-heading"
          ref={resultsHeadingRef}
          tabIndex={-1}
          className="m-0 text-xl font-bold text-slate-900 focus:rounded focus:outline-3 focus:outline-offset-4 focus:outline-blue-700"
        >
          Verified Plan: {result.input.eventType}
        </h2>
        <p className="mt-1.5 mb-0 flex flex-wrap gap-3.5 text-sm text-slate-600">
          <span className="inline-flex items-center gap-1">
            <Calendar size={14} aria-hidden="true" /> {formatDisplayDate(result.input.eventDate)}
          </span>
          <span>Venue: {result.input.venueType}</span>
          <span>Guests: {result.input.guestCount}</span>
          <span>Cap: {formatInr(result.input.budget)}</span>
        </p>
      </div>
      <ExportButtonsGroup onExportMd={onExportMd} onExportIcs={onExportIcs} onPrint={onPrint} />
    </div>
  );
}

function VerifiedResultsSection({
  res,
  c,
}: Readonly<{
  res: PlanResult;
  c: ReturnType<typeof usePlannerController>;
}>): React.JSX.Element {
  const slug = `${toSafeSlug(res.input.eventType)}-${res.input.eventDate}`;
  return (
    <section aria-labelledby="results-heading" className="flex flex-col gap-4">
      <ResultsHeader
        result={res}
        resultsHeadingRef={c.resultsHeadingRef}
        onExportMd={() => {
          triggerDownload(exportToMarkdown(res), `${slug}.md`, "text/markdown;charset=utf-8");
        }}
        onExportIcs={() => {
          triggerDownload(exportToICS(res), `${slug}.ics`, "text/calendar;charset=utf-8");
        }}
        onPrint={() => {
          window.print();
        }}
      />
      <div className="results-workspace grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(290px,1fr)]">
        <PlanTabs
          result={res}
          selectedItemId={c.selectedItemId}
          onSelectItem={c.selectItem}
          checkedChecklistIds={c.checkedChecklistIds}
          onToggleChecklistItem={c.toggleChecklist}
        />
        <ExplainDrawer
          selectedItemId={c.selectedItemId}
          result={res}
          onClose={c.closeExplain}
          headingRef={c.explainHeadingRef}
        />
      </div>
    </section>
  );
}

/**
 * Client orchestrator shell managing NDJSON streaming to /api/plan,
 * abort-on-resubmit, focus management on completion, and export actions.
 */
export function PlannerApp({ defaultToday }: Readonly<PlannerAppProps>): React.JSX.Element {
  const c = usePlannerController(CLIENT_STREAM_TIMEOUT_MS);
  return (
    <div className="flex flex-col gap-6">
      <EventForm
        defaultToday={defaultToday}
        isSubmitting={c.isStreaming}
        onSubmit={(payload) => {
          void c.handleSubmit(payload);
        }}
        onCancel={c.handleCancel}
      />
      <AssumptionsGuide />
      <WarRoom
        isStreaming={c.isStreaming}
        activeStage={c.activeStage}
        statusMessage={c.statusMessage}
        roundTraces={c.roundTraces}
        liveRoundSummary={c.liveRoundSummary}
        result={c.result}
        errorMessage={c.errorMessage}
      />
      {c.result ? <VerifiedResultsSection res={c.result} c={c} /> : null}
    </div>
  );
}
