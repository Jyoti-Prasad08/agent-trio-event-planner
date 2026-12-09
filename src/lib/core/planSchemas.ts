import { z } from "zod";
import { MAX_CHECKLIST_DUE_OFFSET_DAYS, TIME_24H_REGEX } from "./rulesCatalog";

z.config({ jitless: true });

export const ArchetypeSchema = z.enum([
  "fest",
  "workshop",
  "wedding",
  "corporate",
  "birthday",
  "community",
]);
export type Archetype = z.infer<typeof ArchetypeSchema>;

const TaskAgentSchema = z.enum(["workhorse", "devils_advocate"]);

const DeliverableSchema = z.enum(["budget", "schedule", "checklist", "audit"]);
export type Deliverable = z.infer<typeof DeliverableSchema>;

const PrioritySchema = z.enum(["critical", "high", "normal"]);

const TaskStepSchema = z.object({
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

const ScheduleCategorySchema = z.enum(["setup", "session", "break", "meal", "wrap-up"]);
export type ScheduleCategory = z.infer<typeof ScheduleCategorySchema>;

const ScheduleItemSchema = z.object({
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

const BudgetItemSchema = z.object({
  id: z.string().regex(/^bud-/, "Budget item id must start with bud-"),
  category: z.string().min(1),
  allocated: z.number().int().min(0),
  rationale: z.string().min(1),
});
export type BudgetItem = z.infer<typeof BudgetItemSchema>;

const ChecklistPhaseSchema = z.enum(["pre-event", "day-before", "event-day", "post-event"]);
export type ChecklistPhase = z.infer<typeof ChecklistPhaseSchema>;

const ChecklistItemSchema = z.object({
  id: z.string().regex(/^chk-/, "Checklist item id must start with chk-"),
  phase: ChecklistPhaseSchema,
  task: z.string().min(1),
  owner: z.string().min(1),
  dueOffsetDays: z.number().int().max(MAX_CHECKLIST_DUE_OFFSET_DAYS),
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

const SeveritySchema = z.enum(["blocking", "warning"]);
export type Severity = z.infer<typeof SeveritySchema>;

const ViolationSourceSchema = z.enum(["verifier", "devils_advocate"]);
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

const DevilsAdvocateCategorySchema = z.enum([
  "budget",
  "schedule",
  "checklist",
  "safety",
  "logistics",
  "accessibility",
]);

const DevilsAdvocateFindingSchema = z.object({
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

const WorkhorseResolutionSchema = z.object({
  violationId: z.string().min(1),
  change: z.string().min(1),
});
export type WorkhorseResolution = z.infer<typeof WorkhorseResolutionSchema>;

const WorkhorseStepResultSchema = z.object({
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
  fallbackStepIds: z.array(z.string()).optional(),
  deadlineExceeded: z.boolean().optional(),
  cacheHit: z.boolean().optional(),
});
export type RoundTrace = z.infer<typeof RoundTraceSchema>;

export const PlanModeSchema = z.enum(["trio", "mixed", "fallback_track_a"]);
export type PlanMode = z.infer<typeof PlanModeSchema>;
