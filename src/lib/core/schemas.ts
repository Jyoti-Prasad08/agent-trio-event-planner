import { z } from "zod";

const HTML_TAG_REGEX = /<[^>]*>/g;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const MULTI_WHITESPACE_REGEX = /\s+/g;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Sanitizes untrusted user text by stripping HTML tags and control characters,
 * collapsing whitespace, and capping length.
 */
export function sanitizeText(raw: string, maxLength: number): string {
  const withoutTags = raw.replace(HTML_TAG_REGEX, "");
  const withoutControl = withoutTags.replace(CONTROL_CHAR_REGEX, "");
  const collapsed = withoutControl.replace(MULTI_WHITESPACE_REGEX, " ").trim();
  return collapsed.slice(0, maxLength).trim();
}

/**
 * Sanitizes untrusted user notes: strips HTML tags and control characters,
 * collapses whitespace, and limits to 400 characters.
 */
export function sanitizeNotes(raw: string): string {
  return sanitizeText(raw, 400);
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

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1) {
    return false;
  }

  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [
    31,
    isLeapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  const maxDay = daysInMonth[month - 1];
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

export const VenueTypeSchema = z.enum(["indoor", "outdoor", "hybrid"]);
export type VenueType = z.infer<typeof VenueTypeSchema>;

export const EventInputSchema = z.object({
  eventType: z
    .string()
    .transform((value) => sanitizeText(value, 80))
    .pipe(
      z
        .string()
        .min(2, "Event type must be at least 2 characters")
        .max(80, "Event type must be at most 80 characters")
    ),
  eventDate: z
    .string()
    .regex(ISO_DATE_REGEX, "Event date must be in YYYY-MM-DD format")
    .refine(isValidCalendarDate, "Event date must be a valid calendar date"),
  budget: z
    .number()
    .int("Budget must be an integer amount in INR")
    .min(1000, "Budget must be at least INR 1,000")
    .max(50000000, "Budget must be at most INR 50,000,000"),
  guestCount: z
    .number()
    .int("Guest count must be an integer")
    .min(5, "Guest count must be at least 5")
    .max(50000, "Guest count must be at most 50,000"),
  venueType: VenueTypeSchema.default("indoor"),
  notes: z
    .string()
    .transform((value) => sanitizeNotes(value))
    .pipe(z.string().max(400, "Notes must be at most 400 characters"))
    .optional(),
});
export type EventInput = z.infer<typeof EventInputSchema>;
export type EventInputRaw = z.input<typeof EventInputSchema>;

export const ArchetypeSchema = z.enum([
  "fest",
  "workshop",
  "wedding",
  "corporate",
  "birthday",
  "community",
]);
export type Archetype = z.infer<typeof ArchetypeSchema>;

export const TaskAgentSchema = z.enum(["workhorse", "devils_advocate"]);
export type TaskAgent = z.infer<typeof TaskAgentSchema>;

export const DeliverableSchema = z.enum(["budget", "schedule", "checklist", "audit"]);
export type Deliverable = z.infer<typeof DeliverableSchema>;

export const PrioritySchema = z.enum(["critical", "high", "normal"]);
export type Priority = z.infer<typeof PrioritySchema>;

export const TaskStepSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  assignedTo: TaskAgentSchema,
  deliverable: DeliverableSchema,
  dependsOn: z.array(z.string()),
  priority: PrioritySchema,
  constraints: z.array(z.string()).min(1),
});
export type TaskStep = z.infer<typeof TaskStepSchema>;

export const TaskGraphSchema = z.object({
  steps: z.array(TaskStepSchema).min(1),
});
export type TaskGraph = z.infer<typeof TaskGraphSchema>;

export const ScheduleCategorySchema = z.enum([
  "setup",
  "session",
  "break",
  "meal",
  "wrap-up",
]);
export type ScheduleCategory = z.infer<typeof ScheduleCategorySchema>;

export const ScheduleItemSchema = z.object({
  id: z.string().regex(/^sch-/, "Schedule item id must start with sch-"),
  startTime: z.string().regex(TIME_24H_REGEX, "startTime must be 24-hour HH:MM"),
  endTime: z.string().regex(TIME_24H_REGEX, "endTime must be 24-hour HH:MM"),
  title: z.string().min(1),
  owner: z.string().min(1),
  location: z.string().min(1),
  category: ScheduleCategorySchema,
  note: z.string(),
});
export type ScheduleItem = z.infer<typeof ScheduleItemSchema>;

export const BudgetItemSchema = z.object({
  id: z.string().regex(/^bud-/, "Budget item id must start with bud-"),
  category: z.string().min(1),
  allocated: z.number().int().min(0),
  rationale: z.string().min(1),
});
export type BudgetItem = z.infer<typeof BudgetItemSchema>;

export const ChecklistPhaseSchema = z.enum([
  "pre-event",
  "day-before",
  "event-day",
  "post-event",
]);
export type ChecklistPhase = z.infer<typeof ChecklistPhaseSchema>;

export const ChecklistItemSchema = z.object({
  id: z.string().regex(/^chk-/, "Checklist item id must start with chk-"),
  phase: ChecklistPhaseSchema,
  task: z.string().min(1),
  owner: z.string().min(1),
  dueOffsetDays: z.number().int().max(14),
  leadTimeDays: z.number().int().min(0),
  dependsOn: z.array(z.string()),
  note: z.string(),
});
export type ChecklistItem = z.infer<typeof ChecklistItemSchema>;

export const PlanSchema = z.object({
  schedule: z.array(ScheduleItemSchema),
  budget: z.array(BudgetItemSchema),
  checklist: z.array(ChecklistItemSchema),
});
export type Plan = z.infer<typeof PlanSchema>;

export const SeveritySchema = z.enum(["blocking", "warning"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const ViolationSourceSchema = z.enum(["verifier", "devils_advocate"]);
export type ViolationSource = z.infer<typeof ViolationSourceSchema>;

export const ViolationSchema = z.object({
  id: z.string().min(1),
  severity: SeveritySchema,
  rule: z.string().min(1),
  category: z.string().min(1),
  targetStepId: z.string().min(1),
  itemIds: z.array(z.string()),
  message: z.string().min(1),
  suggestedFix: z.string(),
  source: ViolationSourceSchema,
});
export type Violation = z.infer<typeof ViolationSchema>;

export const DevilsAdvocateCategorySchema = z.enum([
  "budget",
  "schedule",
  "checklist",
  "safety",
  "logistics",
  "accessibility",
]);
export type DevilsAdvocateCategory = z.infer<typeof DevilsAdvocateCategorySchema>;

export const DevilsAdvocateFindingSchema = z.object({
  id: z.string().min(1),
  severity: SeveritySchema,
  category: DevilsAdvocateCategorySchema,
  targetStepId: z.string().min(1),
  itemIds: z.array(z.string()),
  issue: z.string().min(1),
  evidence: z.string().min(1),
  suggestedFix: z.string().min(1),
});
export type DevilsAdvocateFinding = z.infer<typeof DevilsAdvocateFindingSchema>;

export const DevilsAdvocateResponseSchema = z.object({
  verdict: z.enum(["approve", "reject"]),
  findings: z.array(DevilsAdvocateFindingSchema).max(6),
});
export type DevilsAdvocateResponse = z.infer<typeof DevilsAdvocateResponseSchema>;

export const WorkhorseResolutionSchema = z.object({
  violationId: z.string().min(1),
  change: z.string().min(1),
});
export type WorkhorseResolution = z.infer<typeof WorkhorseResolutionSchema>;

export const WorkhorseStepResultSchema = z.object({
  stepId: z.string().min(1),
  schedule: z.array(ScheduleItemSchema).optional(),
  budget: z.array(BudgetItemSchema).optional(),
  checklist: z.array(ChecklistItemSchema).optional(),
  resolutions: z.array(WorkhorseResolutionSchema).optional(),
});
export type WorkhorseStepResult = z.infer<typeof WorkhorseStepResultSchema>;

export const WorkhorseResponseSchema = z.object({
  stepResults: z.array(WorkhorseStepResultSchema).min(1),
});
export type WorkhorseResponse = z.infer<typeof WorkhorseResponseSchema>;

export const RoundTraceSchema = z.object({
  round: z.number().int().min(1),
  startedAt: z.string().min(1),
  durationMs: z.number().min(0),
  deterministicViolationCount: z.number().int().min(0),
  llmFindingCount: z.number().int().min(0),
  firewallDroppedCount: z.number().int().min(0),
  blockingCount: z.number().int().min(0),
  warningCount: z.number().int().min(0),
  rejectedStepIds: z.array(z.string()),
  reworkedStepIds: z.array(z.string()),
  fallbackUsed: z.boolean(),
  fallbackReason: z.string().optional(),
});
export type RoundTrace = z.infer<typeof RoundTraceSchema>;

export const PlanModeSchema = z.enum(["trio", "fallback_track_a"]);
export type PlanMode = z.infer<typeof PlanModeSchema>;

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
  }) as Record<string, unknown>;
}
