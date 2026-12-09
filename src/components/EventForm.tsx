"use client";

import { useId, useRef, useState } from "react";
import { AlertCircle, ChevronDown, ShieldAlert, Sparkles } from "lucide-react";
import {
  EventInputSchema,
  type EventInput,
  type VenueType,
  validateEventDateNotPast,
} from "../lib/core/schemas";
import { formatInr } from "../lib/export/format";

export interface EventFormSubmitPayload extends EventInput {
  simulateOutage: boolean;
}

export interface EventFormProps {
  defaultToday: string;
  isSubmitting: boolean;
  onSubmit: (payload: EventFormSubmitPayload) => void;
  onCancel?: () => void;
}

interface PresetSpec {
  id: string;
  label: string;
  eventType: string;
  budget: number;
  guestCount: number;
  venueType: VenueType;
  notes: string;
}

interface FormErrors {
  eventType?: string;
  eventDate?: string;
  budget?: string;
  guestCount?: string;
  venueType?: string;
  notes?: string;
}

const EVENT_PRESETS: readonly PresetSpec[] = [
  {
    id: "preset-fest",
    label: "College Fest",
    eventType: "College Fest",
    budget: 180000,
    guestCount: 250,
    venueType: "outdoor",
    notes: "Live stage, student clubs, sound check by 8:30 AM",
  },
  {
    id: "preset-workshop",
    label: "AI Workshop",
    eventType: "AI Workshop",
    budget: 45000,
    guestCount: 60,
    venueType: "indoor",
    notes: "Hands-on laptops, projector, Wi-Fi check and refreshments",
  },
  {
    id: "preset-wedding",
    label: "Outdoor Wedding",
    eventType: "Outdoor Wedding",
    budget: 450000,
    guestCount: 200,
    venueType: "outdoor",
    notes: "Covered rain canopy backup, vegetarian dinner service",
  },
  {
    id: "preset-community",
    label: "Ultra-Tight Community Drive",
    eventType: "Ultra-Tight Community Drive",
    budget: 5000,
    guestCount: 100,
    venueType: "outdoor",
    notes: "Zero-cost campus venue, in-kind sponsor water and BYO tools",
  },
];

function addDaysToIso(isoDate: string, days: number): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) {
    return isoDate;
  }
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return isoDate;
  }
  const utc = new Date(Date.UTC(year, month - 1, day + days));
  return utc.toISOString().slice(0, 10);
}

/**
 * Accessible event specification form with preset chips, collapsible optional fields,
 * Simulate API Outage switch, and client-side Zod validation matching server rules.
 */
export function EventForm({
  defaultToday,
  isSubmitting,
  onSubmit,
  onCancel,
}: EventFormProps): React.JSX.Element {
  const formId = useId();
  const [eventType, setEventType] = useState<string>("AI Workshop");
  const [eventDate, setEventDate] = useState<string>(() =>
    addDaysToIso(defaultToday, 14)
  );
  const [budgetText, setBudgetText] = useState<string>("45000");
  const [guestCountText, setGuestCountText] = useState<string>("60");
  const [venueType, setVenueType] = useState<VenueType>("indoor");
  const [notes, setNotes] = useState<string>("");
  const [simulateOutage, setSimulateOutage] = useState<boolean>(false);
  const [errors, setErrors] = useState<FormErrors>({});

  const eventTypeRef = useRef<HTMLInputElement>(null);
  const eventDateRef = useRef<HTMLInputElement>(null);
  const budgetRef = useRef<HTMLInputElement>(null);
  const guestCountRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLTextAreaElement>(null);

  const eventTypeId = `${formId}-event-type`;
  const eventDateId = `${formId}-event-date`;
  const budgetId = `${formId}-budget`;
  const guestCountId = `${formId}-guests`;
  const venueTypeId = `${formId}-venue`;
  const notesId = `${formId}-notes`;
  const notesCounterId = `${formId}-notes-counter`;
  const outageSwitchId = `${formId}-outage-switch`;
  const outageLabelId = `${formId}-outage-label`;

  const applyPreset = (preset: PresetSpec): void => {
    setEventType(preset.eventType);
    setBudgetText(String(preset.budget));
    setGuestCountText(String(preset.guestCount));
    setVenueType(preset.venueType);
    setNotes(preset.notes);
    setErrors({});
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>): void => {
    event.preventDefault();

    const parsedBudget = Number(budgetText.trim());
    const parsedGuests = Number(guestCountText.trim());
    const nextErrors: FormErrors = {};

    const candidate = {
      eventType,
      eventDate,
      budget: Number.isFinite(parsedBudget) ? parsedBudget : -1,
      guestCount: Number.isFinite(parsedGuests) ? parsedGuests : -1,
      venueType,
      notes: notes.trim().length > 0 ? notes : undefined,
    };

    const zodResult = EventInputSchema.safeParse(candidate);
    if (!zodResult.success) {
      const flattened = zodResult.error.flatten().fieldErrors;
      if (flattened.eventType?.[0]) {
        nextErrors.eventType = flattened.eventType[0];
      }
      if (flattened.eventDate?.[0]) {
        nextErrors.eventDate = flattened.eventDate[0];
      }
      if (flattened.budget?.[0]) {
        nextErrors.budget =
          budgetText.trim() === ""
            ? "Budget is required (minimum INR 1,000)."
            : flattened.budget[0];
      }
      if (flattened.guestCount?.[0]) {
        nextErrors.guestCount =
          guestCountText.trim() === ""
            ? "Guest count is required (minimum 5)."
            : flattened.guestCount[0];
      }
      if (flattened.venueType?.[0]) {
        nextErrors.venueType = flattened.venueType[0];
      }
      if (flattened.notes?.[0]) {
        nextErrors.notes = flattened.notes[0];
      }
    }

    if (
      !nextErrors.eventDate &&
      !validateEventDateNotPast(eventDate, defaultToday)
    ) {
      nextErrors.eventDate = `Event date (${eventDate}) cannot be earlier than today (${defaultToday}).`;
    }

    if (notes.length > 400 && !nextErrors.notes) {
      nextErrors.notes = "Notes must be at most 400 characters.";
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      if (nextErrors.eventType) {
        eventTypeRef.current?.focus();
      } else if (nextErrors.eventDate) {
        eventDateRef.current?.focus();
      } else if (nextErrors.budget) {
        budgetRef.current?.focus();
      } else if (nextErrors.guestCount) {
        guestCountRef.current?.focus();
      } else if (nextErrors.notes) {
        notesRef.current?.focus();
      }
      return;
    }

    if (!zodResult.success) {
      return;
    }

    setErrors({});
    onSubmit({
      ...zodResult.data,
      simulateOutage,
    });
  };

  const numericBudgetPreview = Number(budgetText);
  const budgetHintId = `${budgetId}-hint`;
  const budgetErrorId = `${budgetId}-error`;
  const budgetDescribedBy = [
    Number.isFinite(numericBudgetPreview) && numericBudgetPreview > 0
      ? budgetHintId
      : null,
    errors.budget ? budgetErrorId : null,
  ]
    .filter((id): id is string => id !== null)
    .join(" ");

  const notesErrorId = `${notesId}-error`;
  const notesDescribedBy = [
    notesCounterId,
    errors.notes ? notesErrorId : null,
  ]
    .filter((id): id is string => id !== null)
    .join(" ");

  return (
    <section
      className="card no-print"
      aria-labelledby={`${formId}-heading`}
    >
      <div className="section-header">
        <div>
          <h2 id={`${formId}-heading`} className="section-title">
            Plan Parameters
          </h2>
          <p className="section-subtitle">
            Define constraints and run the Mastermind, Workhorse, and
            Devil&apos;s Advocate verification loop.
          </p>
        </div>
      </div>

      <div className="preset-section">
        <span className="preset-label" id={`${formId}-presets-label`}>
          Quick Presets
        </span>
        <div
          className="preset-chips"
          role="group"
          aria-labelledby={`${formId}-presets-label`}
        >
          {EVENT_PRESETS.map((preset) => {
            const isSelected =
              eventType.trim().toLowerCase() === preset.eventType.toLowerCase();
            return (
              <button
                key={preset.id}
                type="button"
                className={`chip-button${isSelected ? " chip-button-active" : ""}`}
                aria-pressed={isSelected}
                onClick={() => applyPreset(preset)}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleSubmit} noValidate className="planner-form">
        <div className="form-grid">
          <div className="field-group">
            <label htmlFor={eventTypeId} className="field-label">
              Event Type <span className="required-mark">*</span>
            </label>
            <input
              ref={eventTypeRef}
              id={eventTypeId}
              name="eventType"
              type="text"
              required
              value={eventType}
              onChange={(e) => {
                setEventType(e.target.value);
                if (errors.eventType) {
                  setErrors((prev) => ({ ...prev, eventType: undefined }));
                }
              }}
              aria-invalid={Boolean(errors.eventType)}
              aria-describedby={
                errors.eventType ? `${eventTypeId}-error` : undefined
              }
              className={`field-input${errors.eventType ? " field-input-error" : ""}`}
              placeholder="e.g., College Fest, AI Workshop"
            />
            {errors.eventType ? (
              <p
                id={`${eventTypeId}-error`}
                role="alert"
                className="field-error"
              >
                <AlertCircle size={14} aria-hidden="true" />
                <span>{errors.eventType}</span>
              </p>
            ) : null}
          </div>

          <div className="field-group">
            <label htmlFor={eventDateId} className="field-label">
              Event Date <span className="required-mark">*</span>
            </label>
            <input
              ref={eventDateRef}
              id={eventDateId}
              name="eventDate"
              type="date"
              required
              value={eventDate}
              onChange={(e) => {
                setEventDate(e.target.value);
                if (errors.eventDate) {
                  setErrors((prev) => ({ ...prev, eventDate: undefined }));
                }
              }}
              aria-invalid={Boolean(errors.eventDate)}
              aria-describedby={
                errors.eventDate ? `${eventDateId}-error` : undefined
              }
              className={`field-input${errors.eventDate ? " field-input-error" : ""}`}
            />
            {errors.eventDate ? (
              <p
                id={`${eventDateId}-error`}
                role="alert"
                className="field-error"
              >
                <AlertCircle size={14} aria-hidden="true" />
                <span>{errors.eventDate}</span>
              </p>
            ) : null}
          </div>

          <div className="field-group">
            <label htmlFor={budgetId} className="field-label">
              Budget (INR) <span className="required-mark">*</span>
            </label>
            <input
              ref={budgetRef}
              id={budgetId}
              name="budget"
              type="number"
              min={1000}
              max={50000000}
              step={1}
              required
              value={budgetText}
              onChange={(e) => {
                setBudgetText(e.target.value);
                if (errors.budget) {
                  setErrors((prev) => ({ ...prev, budget: undefined }));
                }
              }}
              aria-invalid={Boolean(errors.budget)}
              aria-describedby={budgetDescribedBy || undefined}
              className={`field-input${errors.budget ? " field-input-error" : ""}`}
            />
            {Number.isFinite(numericBudgetPreview) &&
            numericBudgetPreview > 0 ? (
              <p id={budgetHintId} className="field-hint">
                Cap: {formatInr(Math.round(numericBudgetPreview))}
              </p>
            ) : null}
            {errors.budget ? (
              <p id={budgetErrorId} role="alert" className="field-error">
                <AlertCircle size={14} aria-hidden="true" />
                <span>{errors.budget}</span>
              </p>
            ) : null}
          </div>

          <div className="field-group">
            <label htmlFor={guestCountId} className="field-label">
              Guest Count <span className="required-mark">*</span>
            </label>
            <input
              ref={guestCountRef}
              id={guestCountId}
              name="guestCount"
              type="number"
              min={5}
              max={50000}
              step={1}
              required
              value={guestCountText}
              onChange={(e) => {
                setGuestCountText(e.target.value);
                if (errors.guestCount) {
                  setErrors((prev) => ({ ...prev, guestCount: undefined }));
                }
              }}
              aria-invalid={Boolean(errors.guestCount)}
              aria-describedby={
                errors.guestCount ? `${guestCountId}-error` : undefined
              }
              className={`field-input${errors.guestCount ? " field-input-error" : ""}`}
            />
            {errors.guestCount ? (
              <p
                id={`${guestCountId}-error`}
                role="alert"
                className="field-error"
              >
                <AlertCircle size={14} aria-hidden="true" />
                <span>{errors.guestCount}</span>
              </p>
            ) : null}
          </div>
        </div>

        <details className="optional-details">
          <summary className="optional-summary">
            <ChevronDown size={16} aria-hidden="true" className="details-chevron" />
            <span>Optional Constraints (Venue Type &amp; Notes)</span>
          </summary>
          <div className="optional-body">
            <div className="field-group">
              <label htmlFor={venueTypeId} className="field-label">
                Venue Type
              </label>
              <select
                id={venueTypeId}
                name="venueType"
                value={venueType}
                onChange={(e) => setVenueType(e.target.value as VenueType)}
                aria-invalid={Boolean(errors.venueType)}
                aria-describedby={
                  errors.venueType ? `${venueTypeId}-error` : undefined
                }
                className="field-input"
              >
                <option value="indoor">Indoor</option>
                <option value="outdoor">Outdoor</option>
                <option value="hybrid">Hybrid (Indoor + Outdoor)</option>
              </select>
              {errors.venueType ? (
                <p
                  id={`${venueTypeId}-error`}
                  role="alert"
                  className="field-error"
                >
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>{errors.venueType}</span>
                </p>
              ) : null}
            </div>

            <div className="field-group">
              <div className="label-row">
                <label htmlFor={notesId} className="field-label">
                  Event Notes &amp; Special Requirements
                </label>
                <span id={notesCounterId} className="char-counter">
                  {notes.length} / 400
                </span>
              </div>
              <textarea
                ref={notesRef}
                id={notesId}
                name="notes"
                rows={3}
                maxLength={400}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  if (errors.notes) {
                    setErrors((prev) => ({ ...prev, notes: undefined }));
                  }
                }}
                aria-invalid={Boolean(errors.notes)}
                aria-describedby={notesDescribedBy}
                className={`field-input field-textarea${errors.notes ? " field-input-error" : ""}`}
                placeholder="Dietary needs, AV requirements, rain backup, sponsor commitments..."
              />
              {errors.notes ? (
                <p id={notesErrorId} role="alert" className="field-error">
                  <AlertCircle size={14} aria-hidden="true" />
                  <span>{errors.notes}</span>
                </p>
              ) : null}
            </div>
          </div>
        </details>

        <div className="form-footer">
          <div className="switch-row">
            <button
              id={outageSwitchId}
              type="button"
              role="switch"
              aria-checked={simulateOutage}
              aria-labelledby={outageLabelId}
              onClick={() => setSimulateOutage((prev) => !prev)}
              className={`switch-button${simulateOutage ? " switch-button-on" : ""}`}
            >
              <span className="switch-thumb" aria-hidden="true" />
              <span className="sr-only">
                {simulateOutage ? "Enabled" : "Disabled"}
              </span>
            </button>
            <div className="switch-copy">
              <label
                id={outageLabelId}
                htmlFor={outageSwitchId}
                className="switch-label"
              >
                <ShieldAlert size={15} aria-hidden="true" />
                <span>Simulate API Outage (Test Track A Fallback)</span>
              </label>
              <span className="switch-state-text">
                {simulateOutage
                  ? "Enabled: bypasses Gemini API and runs deterministic Track A planner."
                  : "Disabled: runs live Agent Trio with automatic fallback on failure."}
              </span>
            </div>
          </div>

          <div className="form-actions">
            {isSubmitting && onCancel ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={onCancel}
              >
                Cancel Run
              </button>
            ) : null}
            <button
              type="submit"
              className="btn btn-primary"
              aria-busy={isSubmitting}
            >
              {isSubmitting
                ? "Re-run Event Plan"
                : "Generate Verified Plan"}
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
