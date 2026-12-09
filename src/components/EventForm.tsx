"use client";

import { useId } from "react";
import { CoreInputsGrid } from "./form/CoreInputsGrid";
import { OptionalConstraints } from "./form/OptionalConstraints";
import { OutageSwitch } from "./form/OutageSwitch";
import { PresetChips } from "./form/PresetChips";
import type { EventFormSubmitPayload } from "./form/types";
import { useEventForm } from "./form/useEventForm";
import { ErrorSummary } from "./ErrorSummary";

export interface EventFormProps {
  defaultToday: string;
  isSubmitting: boolean;
  onSubmit: (payload: EventFormSubmitPayload) => void;
  onCancel?: () => void;
}

function FormHeader({ headingId }: Readonly<{ headingId: string }>): React.JSX.Element {
  return (
    <div className="mb-4">
      <h2 id={headingId} className="m-0 text-xl font-bold text-slate-900">
        Plan Parameters
      </h2>
      <p className="mt-1 mb-0 text-sm text-slate-600">
        Define constraints and run the Mastermind, Workhorse, and Devil&apos;s Advocate verification
        loop.
      </p>
    </div>
  );
}

function FormFooterBar({
  formId,
  checked,
  isSubmitting,
  onToggleOutage,
  onCancel,
}: Readonly<{
  formId: string;
  checked: boolean;
  isSubmitting: boolean;
  onToggleOutage: () => void;
  onCancel?: (() => void) | undefined;
}>): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-2">
      <OutageSwitch
        switchId={`${formId}-outage-switch`}
        labelId={`${formId}-outage-label`}
        checked={checked}
        onToggle={onToggleOutage}
      />
      <div className="flex flex-wrap gap-2.5">
        {isSubmitting && onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-slate-500 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-100"
          >
            Cancel Run
          </button>
        ) : null}
        <button
          type="submit"
          aria-busy={isSubmitting}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-lg border border-transparent bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
        >
          {isSubmitting ? "Re-run Event Plan" : "Generate Verified Plan"}
        </button>
      </div>
    </div>
  );
}

/**
 * Accessible event specification form with preset chips, collapsible optional fields,
 * Simulate API Outage switch, ErrorSummary, and client-side Zod validation.
 */
export function EventForm({
  defaultToday,
  isSubmitting,
  onSubmit,
  onCancel,
}: Readonly<EventFormProps>): React.JSX.Element {
  const formId = useId();
  const s = useEventForm(defaultToday, onSubmit);
  return (
    <section
      className="no-print print-card rounded-[10px] border border-slate-300 bg-white p-5 shadow-xs"
      aria-labelledby={`${formId}-heading`}
    >
      <FormHeader headingId={`${formId}-heading`} />
      <PresetChips
        labelId={`${formId}-presets-label`}
        currentEventType={s.eventType}
        onSelectPreset={s.applyPreset}
      />
      <form onSubmit={s.handleSubmit} noValidate className="flex flex-col gap-4">
        <ErrorSummary
          headingId={`${formId}-error-summary`}
          errors={s.errors}
          errorVersion={s.errorVersion}
          onFocusField={s.focusField}
        />
        <CoreInputsGrid s={s} />
        <OptionalConstraints
          venueTypeId="field-venueType"
          notesId="field-notes"
          notesCounterId={`${formId}-notes-counter`}
          venueType={s.venueType}
          notes={s.notes}
          errors={s.errors}
          notesRef={s.refs.notes}
          onVenueTypeChange={s.setVenueType}
          onNotesChange={(v) => {
            s.setNotes(v);
            s.clearFieldError("notes");
          }}
        />
        <FormFooterBar
          formId={formId}
          checked={s.simulateOutage}
          isSubmitting={isSubmitting}
          onToggleOutage={() => {
            s.setSimulateOutage((p) => !p);
          }}
          onCancel={onCancel}
        />
      </form>
    </section>
  );
}
