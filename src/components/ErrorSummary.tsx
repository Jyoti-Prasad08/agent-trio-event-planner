"use client";

import { useEffect, useRef } from "react";
import { AlertCircle } from "lucide-react";
import type { FormErrors } from "./form/types";

export interface ErrorSummaryProps {
  headingId: string;
  errors: FormErrors;
  errorVersion: number;
  onFocusField: (field: keyof FormErrors) => void;
}

const FIELD_LABELS: Readonly<Record<keyof FormErrors, string>> = {
  eventType: "Event Type",
  eventDate: "Event Date",
  budget: "Budget (INR)",
  guestCount: "Guest Count",
  venueType: "Venue Type",
  notes: "Event Notes",
};

/**
 * Accessible validation error summary rendered with role="alert" and programmatic
 * focus on invalid submission, providing anchor links to jump directly to invalid inputs.
 */
export function ErrorSummary({
  headingId,
  errors,
  errorVersion,
  onFocusField,
}: Readonly<ErrorSummaryProps>): React.JSX.Element | null {
  const summaryRef = useRef<HTMLDivElement | null>(null);
  const entries = (Object.entries(errors) as [keyof FormErrors, string | undefined][]).filter(
    (entry): entry is [keyof FormErrors, string] => Boolean(entry[1])
  );

  useEffect(() => {
    if (errorVersion > 0 && entries.length > 0) {
      summaryRef.current?.focus();
    }
  }, [errorVersion, entries.length]);

  if (entries.length === 0) {
    return null;
  }

  return (
    <div
      ref={summaryRef}
      role="alert"
      tabIndex={-1}
      aria-labelledby={headingId}
      className="rounded-lg border border-red-300 bg-red-100 px-4 py-3 text-red-900 focus:outline-3 focus:outline-offset-2 focus:outline-red-800"
    >
      <div className="flex items-center gap-2 font-bold">
        <AlertCircle size={16} aria-hidden="true" />
        <h3 id={headingId} className="m-0 text-sm font-bold">
          Please fix {entries.length} validation {entries.length === 1 ? "error" : "errors"}
        </h3>
      </div>
      <ul className="mt-2 mb-0 list-disc space-y-1 pl-5 text-xs">
        {entries.map(([field, message]) => (
          <li key={field}>
            <a
              href={`#field-${field}`}
              onClick={(e) => {
                e.preventDefault();
                onFocusField(field);
              }}
              className="inline-flex min-h-[44px] items-center font-semibold text-red-900 underline"
            >
              {FIELD_LABELS[field]}
            </a>
            : {message}
          </li>
        ))}
      </ul>
    </div>
  );
}
