import { z } from "zod";
import { MAX_NOTES_LENGTH, MIN_BUDGET_INR, MIN_GUEST_COUNT } from "../../lib/core/rulesCatalog";
import {
  type EventInput,
  EventInputSchema,
  type VenueType,
  validateEventDateNotPast,
} from "../../lib/core/schemas";
import { formatInr } from "../../lib/export/format";

export interface EventFormSubmitPayload extends EventInput {
  simulateOutage: boolean;
}

export interface PresetSpec {
  id: string;
  label: string;
  eventType: string;
  budget: number;
  guestCount: number;
  venueType: VenueType;
  notes: string;
}

export interface FormErrors {
  eventType?: string | undefined;
  eventDate?: string | undefined;
  budget?: string | undefined;
  guestCount?: string | undefined;
  venueType?: string | undefined;
  notes?: string | undefined;
}

export const EVENT_PRESETS: readonly PresetSpec[] = [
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

export function addDaysToIso(isoDate: string, days: number): string {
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

export interface RawFormValues {
  eventType: string;
  eventDate: string;
  budgetText: string;
  guestCountText: string;
  venueType: VenueType;
  notes: string;
  defaultToday: string;
}

const SIMPLE_ERROR_KEYS = ["eventType", "eventDate", "venueType", "notes"] as const;

function resolveNumericFieldError(
  rawList: string[] | undefined,
  rawText: string,
  requiredMessage: string
): string | undefined {
  const first = rawList?.[0];
  if (!first) {
    return undefined;
  }
  return rawText.trim() === "" ? requiredMessage : first;
}

function mapZodFieldErrors(
  flattened: Record<string, string[] | undefined>,
  values: RawFormValues
): FormErrors {
  const errors: FormErrors = {};
  for (const key of SIMPLE_ERROR_KEYS) {
    const msg = flattened[key]?.[0];
    if (msg) {
      errors[key] = msg;
    }
  }
  const budgetErr = resolveNumericFieldError(
    flattened.budget,
    values.budgetText,
    `Budget is required (minimum ${formatInr(MIN_BUDGET_INR)}).`
  );
  if (budgetErr) {
    errors.budget = budgetErr;
  }
  const guestErr = resolveNumericFieldError(
    flattened.guestCount,
    values.guestCountText,
    `Guest count is required (minimum ${String(MIN_GUEST_COUNT)}).`
  );
  if (guestErr) {
    errors.guestCount = guestErr;
  }
  return errors;
}

function appendExtraFormErrors(errors: FormErrors, values: RawFormValues): void {
  if (!errors.eventDate && !validateEventDateNotPast(values.eventDate, values.defaultToday)) {
    errors.eventDate = `Event date (${values.eventDate}) cannot be earlier than today (${values.defaultToday}).`;
  }
  if (values.notes.length > MAX_NOTES_LENGTH && !errors.notes) {
    errors.notes = `Notes must be at most ${String(MAX_NOTES_LENGTH)} characters.`;
  }
}

export function validateEventFormInput(
  values: RawFormValues
): { ok: true; data: EventInput } | { ok: false; errors: FormErrors } {
  const parsedBudget = Number(values.budgetText.trim());
  const parsedGuests = Number(values.guestCountText.trim());
  const candidate = {
    eventType: values.eventType,
    eventDate: values.eventDate,
    budget: Number.isFinite(parsedBudget) ? parsedBudget : -1,
    guestCount: Number.isFinite(parsedGuests) ? parsedGuests : -1,
    venueType: values.venueType,
    notes: values.notes.trim().length > 0 ? values.notes : undefined,
  };
  const zodResult = EventInputSchema.safeParse(candidate);
  const errors: FormErrors = zodResult.success
    ? {}
    : mapZodFieldErrors(z.flattenError(zodResult.error).fieldErrors, values);
  appendExtraFormErrors(errors, values);
  return Object.keys(errors).length > 0 || !zodResult.success
    ? { ok: false, errors }
    : { ok: true, data: zodResult.data };
}
