"use client";

import { AlertCircle, ChevronDown } from "lucide-react";
import { MAX_NOTES_LENGTH } from "../../lib/core/rulesCatalog";
import type { VenueType } from "../../lib/core/schemas";
import type { FormErrors } from "./types";

export interface OptionalConstraintsProps {
  venueTypeId: string;
  notesId: string;
  notesCounterId: string;
  venueType: VenueType;
  notes: string;
  errors: FormErrors;
  notesRef: React.RefObject<HTMLTextAreaElement | null>;
  onVenueTypeChange: (value: VenueType) => void;
  onNotesChange: (value: string) => void;
}

const VENUE_OPTIONS: readonly { value: VenueType; label: string }[] = [
  { value: "indoor", label: "Indoor" },
  { value: "outdoor", label: "Outdoor" },
  { value: "hybrid", label: "Hybrid (Indoor + Outdoor)" },
];

function VenueTypeRadioGroup({
  venueTypeId,
  venueType,
  error,
  onVenueTypeChange,
}: Readonly<{
  venueTypeId: string;
  venueType: VenueType;
  error: string | undefined;
  onVenueTypeChange: (value: VenueType) => void;
}>): React.JSX.Element {
  return (
    <fieldset
      id={venueTypeId}
      aria-describedby={error ? `${venueTypeId}-error` : undefined}
      className="m-0 border-0 p-0"
    >
      <legend className="mb-2 text-sm font-semibold text-slate-900">Venue Type</legend>
      <div className="flex flex-wrap gap-2.5">
        {VENUE_OPTIONS.map((opt) => {
          const checked = venueType === opt.value;
          return (
            <label
              key={opt.value}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-semibold transition-colors ${
                checked
                  ? "border-blue-700 bg-blue-50 text-blue-900 ring-1 ring-blue-700"
                  : "border-slate-500 bg-white text-slate-900 hover:border-blue-700"
              }`}
            >
              <input
                type="radio"
                name="venueType"
                value={opt.value}
                checked={checked}
                onChange={() => {
                  onVenueTypeChange(opt.value);
                }}
                className="h-4 w-4 cursor-pointer accent-blue-700"
              />
              <span>{opt.label}</span>
            </label>
          );
        })}
      </div>
      {error ? (
        <p
          id={`${venueTypeId}-error`}
          role="alert"
          className="mt-1.5 mb-0 inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-red-800"
        >
          <AlertCircle size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </fieldset>
  );
}

function NotesTextarea({
  notesId,
  notesCounterId,
  notes,
  error,
  notesRef,
  onNotesChange,
}: Readonly<{
  notesId: string;
  notesCounterId: string;
  notes: string;
  error: string | undefined;
  notesRef: React.RefObject<HTMLTextAreaElement | null>;
  onNotesChange: (value: string) => void;
}>): React.JSX.Element {
  const notesErrorId = `${notesId}-error`;
  const describedBy = error ? `${notesCounterId} ${notesErrorId}` : notesCounterId;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={notesId} className="text-sm font-semibold text-slate-900">
          Event Notes &amp; Special Requirements
        </label>
        <span id={notesCounterId} className="text-[0.8125rem] text-slate-600 tabular-nums">
          {notes.length} / {MAX_NOTES_LENGTH}
        </span>
      </div>
      <textarea
        ref={notesRef}
        id={notesId}
        name="notes"
        rows={3}
        maxLength={MAX_NOTES_LENGTH}
        value={notes}
        onChange={(e) => {
          onNotesChange(e.target.value);
        }}
        aria-invalid={Boolean(error)}
        aria-describedby={describedBy}
        className={`w-full resize-y rounded-md border px-3 py-2 text-[0.95rem] text-slate-900 ${
          error ? "border-red-800 bg-red-50/40" : "border-slate-500 bg-white"
        }`}
        placeholder="Dietary needs, AV requirements, rain backup, sponsor commitments..."
      />
      {error ? (
        <p
          id={notesErrorId}
          role="alert"
          className="m-0 inline-flex items-center gap-1.5 text-[0.8125rem] font-semibold text-red-800"
        >
          <AlertCircle size={14} aria-hidden="true" />
          <span>{error}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * Collapsible disclosure panel for optional venue type and sanitized event notes.
 */
export function OptionalConstraints(props: Readonly<OptionalConstraintsProps>): React.JSX.Element {
  return (
    <details className="group rounded-lg border border-slate-300 bg-slate-100 px-3.5 py-1.5">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-sm font-semibold text-slate-900">
        <ChevronDown
          size={16}
          aria-hidden="true"
          className="transition-transform group-open:rotate-180"
        />
        <span>Optional Constraints (Venue Type &amp; Notes)</span>
      </summary>
      <div className="mt-3.5 grid grid-cols-1 gap-3.5 pb-2">
        <VenueTypeRadioGroup
          venueTypeId={props.venueTypeId}
          venueType={props.venueType}
          error={props.errors.venueType}
          onVenueTypeChange={props.onVenueTypeChange}
        />
        <NotesTextarea
          notesId={props.notesId}
          notesCounterId={props.notesCounterId}
          notes={props.notes}
          error={props.errors.notes}
          notesRef={props.notesRef}
          onNotesChange={props.onNotesChange}
        />
      </div>
    </details>
  );
}
