import { diffDays, parseIsoDateToUtcDay } from "./dates";
import { MAX_GUEST_COUNT, MIN_BUDGET_INR, MIN_GUEST_COUNT } from "./rulesCatalog";
import type { EventInput, Plan, TaskGraph, Violation } from "./schemas";
import { VERIFIER_RULES, verifyPlan } from "./verifier";

export type ScenarioStatus = "resilient" | "at_risk" | "breaks";

export interface ScenarioReport {
  id: string;
  label: string;
  mutatedInput: EventInput;
  baselineBlockingCount: number;
  scenarioBlockingCount: number;
  newlyBrokenViolations: Violation[];
  stillPassingCount: number;
  status: ScenarioStatus;
}

export interface RunScenariosParams {
  input: EventInput;
  plan: Plan;
  taskGraph: TaskGraph;
  today: string;
}

interface ScenarioSpec {
  id: string;
  label: string;
  mutatedInput: EventInput;
}

interface BaselineMetrics {
  blockingCount: number;
  signatures: ReadonlySet<string>;
  violatedRules: ReadonlySet<string>;
}

function utcDayToIsoDate(utcDay: number): string {
  const z = utcDay + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365
  );
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const d = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const m = mp + (mp < 10 ? 3 : -9);
  const year = y + (m <= 2 ? 1 : 0);
  return `${String(year).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function violationSignature(violation: Violation): string {
  const sortedIds = [...violation.itemIds].sort((a, b) => a.localeCompare(b)).join(",");
  return `${violation.rule}::${violation.severity}::${sortedIds}`;
}

function classifyScenarioStatus(input: {
  scenarioViolations: Violation[];
  newlyBroken: Violation[];
  scenarioBlockingCount: number;
  baselineBlockingCount: number;
}): ScenarioStatus {
  const hasNewBlocking = input.newlyBroken.some((v) => v.severity === "blocking");
  if (input.scenarioBlockingCount > input.baselineBlockingCount || hasNewBlocking) {
    return "breaks";
  }
  const hasWarning = input.scenarioViolations.some((v) => v.severity === "warning");
  if (input.scenarioBlockingCount > 0 || input.newlyBroken.length > 0 || hasWarning) {
    return "at_risk";
  }
  return "resilient";
}

function countStillPassingRules(
  baseline: BaselineMetrics,
  scenarioViolations: Violation[]
): number {
  const scenarioRules = new Set(scenarioViolations.map((v) => v.rule));
  return Object.values(VERIFIER_RULES).filter(
    (rule) => !baseline.violatedRules.has(rule) && !scenarioRules.has(rule)
  ).length;
}

function evaluateScenario(
  spec: ScenarioSpec,
  ctx: RunScenariosParams,
  baseline: BaselineMetrics
): ScenarioReport {
  const scenarioViolations = verifyPlan(spec.mutatedInput, ctx.plan, ctx.taskGraph, ctx.today);
  const scenarioBlockingCount = scenarioViolations.filter((v) => v.severity === "blocking").length;
  const newlyBrokenViolations = scenarioViolations.filter(
    (v) => !baseline.signatures.has(violationSignature(v))
  );
  const status = classifyScenarioStatus({
    scenarioViolations,
    newlyBroken: newlyBrokenViolations,
    scenarioBlockingCount,
    baselineBlockingCount: baseline.blockingCount,
  });
  return {
    id: spec.id,
    label: spec.label,
    mutatedInput: spec.mutatedInput,
    baselineBlockingCount: baseline.blockingCount,
    scenarioBlockingCount,
    newlyBrokenViolations,
    stillPassingCount: countStillPassingRules(baseline, scenarioViolations),
    status,
  };
}

function buildCompressedDateSpec(input: EventInput, today: string): ScenarioSpec | null {
  const daysUntilEvent = diffDays(today, input.eventDate);
  if (daysUntilEvent <= 2) return null;
  const compressedDays = Math.max(1, Math.floor(daysUntilEvent * 0.5));
  const compressedDate = utcDayToIsoDate(parseIsoDateToUtcDay(today) + compressedDays);
  return {
    id: "compressed-timeline",
    label: "Compressed Timeline (-50% days remaining)",
    mutatedInput: { ...input, eventDate: compressedDate },
  };
}

function buildScenarioSpecs(input: EventInput, today: string): ScenarioSpec[] {
  const surgedGuests = Math.min(
    MAX_GUEST_COUNT,
    Math.max(MIN_GUEST_COUNT, Math.round(input.guestCount * 1.2))
  );
  const cutBudget = Math.max(MIN_BUDGET_INR, Math.round(input.budget * 0.85));
  const specs: ScenarioSpec[] = [
    {
      id: "guest-surge",
      label: "Guest Surge (+20% guests)",
      mutatedInput: { ...input, guestCount: surgedGuests },
    },
    {
      id: "budget-cut",
      label: "Budget Cut (-15% budget)",
      mutatedInput: { ...input, budget: cutBudget },
    },
    {
      id: "combined-stress",
      label: "Combined Stress (+20% guests & -15% budget)",
      mutatedInput: { ...input, guestCount: surgedGuests, budget: cutBudget },
    },
  ];
  const compressed = buildCompressedDateSpec(input, today);
  if (compressed !== null) specs.push(compressed);
  return specs;
}

/**
 * Deterministically stress-tests an existing EventInput + Plan against 3 to 4
 * perturbed scenarios using the pure deterministic verifier with zero LLM calls.
 */
export function runWhatIfScenarios(
  ...args: [RunScenariosParams] | [EventInput, Plan, TaskGraph, string]
): ScenarioReport[] {
  const ctx: RunScenariosParams =
    args.length === 1
      ? args[0]
      : { input: args[0], plan: args[1], taskGraph: args[2], today: args[3] };

  const baselineViolations = verifyPlan(ctx.input, ctx.plan, ctx.taskGraph, ctx.today);
  const baseline: BaselineMetrics = {
    blockingCount: baselineViolations.filter((v) => v.severity === "blocking").length,
    signatures: new Set(baselineViolations.map(violationSignature)),
    violatedRules: new Set(baselineViolations.map((v) => v.rule)),
  };

  return buildScenarioSpecs(ctx.input, ctx.today).map((spec) =>
    evaluateScenario(spec, ctx, baseline)
  );
}
