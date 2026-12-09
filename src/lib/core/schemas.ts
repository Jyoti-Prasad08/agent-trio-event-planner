import { z } from "zod";
import {
  ArchetypeSchema,
  PlanModeSchema,
  PlanSchema,
  RoundTraceSchema,
  TaskGraphSchema,
  ViolationSchema,
} from "./planSchemas";
import {
  ISO_DATE_REGEX,
  MAX_BUDGET_INR,
  MAX_EVENT_TYPE_LENGTH,
  MAX_GUEST_COUNT,
  MAX_NOTES_LENGTH,
  MIN_BUDGET_INR,
  MIN_GUEST_COUNT,
} from "./rulesCatalog";

z.config({ jitless: true });

export * from "./planSchemas";

const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const MULTI_WHITESPACE_REGEX = /\s+/g;

function stripHtmlTags(raw: string): string {
  let out = "";
  let inTag = false;
  for (const ch of raw) {
    if (ch === "<") {
      inTag = true;
    } else if (ch === ">" && inTag) {
      inTag = false;
    } else if (!inTag) {
      out += ch;
    }
  }
  return out;
}

/**
 * Sanitizes untrusted user text by stripping HTML tags and control characters,
 * collapsing whitespace, and capping length.
 */
function sanitizeText(raw: string, maxLength: number): string {
  const withoutTags = stripHtmlTags(raw);
  const withoutControl = withoutTags.replace(CONTROL_CHAR_REGEX, "");
  const collapsed = withoutControl.replace(MULTI_WHITESPACE_REGEX, " ").trim();
  return collapsed.slice(0, maxLength).trim();
}

/**
 * Sanitizes untrusted user notes: strips HTML tags and control characters,
 * collapses whitespace, and limits to 400 characters.
 */
export function sanitizeNotes(raw: string): string {
  return sanitizeText(raw, MAX_NOTES_LENGTH);
}

function getDaysInMonth(year: number, month: number): number | undefined {
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const days = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[month - 1];
}

function isValidYmdNumbers(year: number, month: number, day: number): boolean {
  return (
    Number.isInteger(year) &&
    Number.isInteger(month) &&
    Number.isInteger(day) &&
    month >= 1 &&
    month <= 12 &&
    day >= 1
  );
}

/**
 * Pure Gregorian calendar validity check for YYYY-MM-DD strings without using Date().
 */
export function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_REGEX.test(dateStr)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!isValidYmdNumbers(year, month, day)) {
    return false;
  }
  const maxDay = getDaysInMonth(year, month);
  return maxDay !== undefined && day <= maxDay;
}

/**
 * Checks that eventDate is a valid calendar date and is not earlier than the injected today (YYYY-MM-DD).
 */
export function validateEventDateNotPast(eventDate: string, today: string): boolean {
  if (!isValidCalendarDate(eventDate) || !isValidCalendarDate(today)) {
    return false;
  }
  return eventDate >= today;
}

const VenueTypeSchema = z.enum(["indoor", "outdoor", "hybrid"]);
export type VenueType = z.infer<typeof VenueTypeSchema>;

export const EventInputSchema = z.object({
  eventType: z
    .string()
    .transform((value) => sanitizeText(value, MAX_EVENT_TYPE_LENGTH))
    .pipe(
      z
        .string()
        .min(2, "Event type must be at least 2 characters")
        .max(
          MAX_EVENT_TYPE_LENGTH,
          `Event type must be at most ${String(MAX_EVENT_TYPE_LENGTH)} characters`
        )
    ),
  eventDate: z
    .string()
    .regex(ISO_DATE_REGEX, "Event date must be in YYYY-MM-DD format")
    .refine(isValidCalendarDate, "Event date must be a valid calendar date"),
  budget: z
    .number()
    .int("Budget must be an integer amount in INR")
    .min(MIN_BUDGET_INR, `Budget must be at least INR ${MIN_BUDGET_INR.toLocaleString("en-US")}`)
    .max(MAX_BUDGET_INR, `Budget must be at most INR ${MAX_BUDGET_INR.toLocaleString("en-US")}`),
  guestCount: z
    .number()
    .int("Guest count must be an integer")
    .min(MIN_GUEST_COUNT, `Guest count must be at least ${String(MIN_GUEST_COUNT)}`)
    .max(MAX_GUEST_COUNT, `Guest count must be at most ${MAX_GUEST_COUNT.toLocaleString("en-US")}`),
  venueType: VenueTypeSchema.default("indoor"),
  notes: z
    .string()
    .transform((value) => sanitizeNotes(value))
    .pipe(
      z
        .string()
        .max(MAX_NOTES_LENGTH, `Notes must be at most ${String(MAX_NOTES_LENGTH)} characters`)
    )
    .optional(),
});
export type EventInput = z.infer<typeof EventInputSchema>;

export const PlanResultSchema = z.object({
  input: EventInputSchema,
  archetype: ArchetypeSchema,
  today: z.string().regex(ISO_DATE_REGEX),
  mode: PlanModeSchema,
  taskGraph: TaskGraphSchema,
  plan: PlanSchema,
  violations: z.array(ViolationSchema),
  unresolved: z.array(ViolationSchema),
  roundTraces: z.array(RoundTraceSchema),
  converged: z.boolean(),
  totalDurationMs: z.number().min(0),
  cacheHit: z.boolean().optional(),
});
export type PlanResult = z.infer<typeof PlanResultSchema>;

/**
 * Converts a Zod v4 schema to a JSON Schema object suitable for Gemini responseJsonSchema
 * using native z.toJSONSchema() (no zod-to-json-schema).
 */
export function toGeminiJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, {
    target: "draft-2020-12",
    reused: "inline",
    io: "input",
  });
}
