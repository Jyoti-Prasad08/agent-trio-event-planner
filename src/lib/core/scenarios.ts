import { diffDays, parseIsoDateToUtcDay } from "./dates";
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

const MAX_GUEST_COUNT = 50000;
const MIN_GUEST_COUNT = 5;
const MIN_BUDGET_INR = 1000;

function utcDayToIsoDate(utcDay: number): string {
  const z = utcDay + 719468;
  const era = Math.floor((z >= 0 ? z : z - 146096) / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor(
    (doe -
      Math.floor(doe / 1460) +
      Math.floor(doe / 36524) -
      Math.floor(doe / 146096)) /
      365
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
  const sortedIds = [...violation.itemIds].sort().join(",");
  return `${violation.rule}::${violation.severity}::${sortedIds}`;
}

function evaluateScenario(
  id: string,
  label: string,
  mutatedInput: EventInput,
  plan: Plan,
  taskGraph: TaskGraph,
  today: string,
  baselineBlockingCount: number,
  baselineSignatures: ReadonlySet<string>,
  baselineViolatedRules: ReadonlySet<string>
): ScenarioReport {
  const scenarioViolations = verifyPlan(mutatedInput, plan, taskGraph, today);
  const scenarioBlockingCount = scenarioViolations.filter(
    (v) => v.severity === "blocking"
  ).length;

  const newlyBrokenViolations = scenarioViolations.filter(
    (v) => !baselineSignatures.has(violationSignature(v))
  );

  const scenarioViolatedRules = new Set(scenarioViolations.map((v) => v.rule));
  const allRuleIds = Object.values(VERIFIER_RULES);
  const stillPassingCount = allRuleIds.filter(
    (rule) => !baselineViolatedRules.has(rule) && !scenarioViolatedRules.has(rule)
  ).length;

  const hasNewBlocking = newlyBrokenViolations.some(
    (v) => v.severity === "blocking"
  );
  const hasAnyWarning = scenarioViolations.some((v) => v.severity === "warning");

  let status: ScenarioStatus = "resilient";
  if (scenarioBlockingCount > baselineBlockingCount || hasNewBlocking) {
    status = "breaks";
  } else if (
    scenarioBlockingCount > 0 ||
    newlyBrokenViolations.length > 0 ||
    hasAnyWarning
  ) {
    status = "at_risk";
  }

  return {
    id,
    label,
    mutatedInput,
    baselineBlockingCount,
    scenarioBlockingCount,
    newlyBrokenViolations,
    stillPassingCount,
    status,
  };
}

/**
 * Deterministically stress-tests an existing EventInput + Plan against 3 to 4
 * perturbed scenarios (guest surge, budget cut, combined stress, and compressed timeline)
 * using the pure deterministic verifier with zero LLM calls.
 */
export function runWhatIfScenarios(
  input: EventInput,
  plan: Plan,
  taskGraph: TaskGraph,
  today: string
): ScenarioReport[] {
  const baselineViolations = verifyPlan(input, plan, taskGraph, today);
  const baselineBlockingCount = baselineViolations.filter(
    (v) => v.severity === "blocking"
  ).length;
  const baselineSignatures = new Set(baselineViolations.map(violationSignature));
  const baselineViolatedRules = new Set(baselineViolations.map((v) => v.rule));

  const surgedGuests = Math.min(
    MAX_GUEST_COUNT,
    Math.max(MIN_GUEST_COUNT, Math.round(input.guestCount * 1.2))
  );
  const cutBudget = Math.max(MIN_BUDGET_INR, Math.round(input.budget * 0.85));

  const scenarioSpecs: Array<{
    id: string;
    label: string;
    mutatedInput: EventInput;
  }> = [
    {
      id: "guest-surge",
      label: "Guest Surge (+20% guests)",
      mutatedInput: {
        ...input,
        guestCount: surgedGuests,
      },
    },
    {
      id: "budget-cut",
      label: "Budget Cut (-15% budget)",
      mutatedInput: {
        ...input,
        budget: cutBudget,
      },
    },
    {
      id: "combined-stress",
      label: "Combined Stress (+20% guests & -15% budget)",
      mutatedInput: {
        ...input,
        guestCount: surgedGuests,
        budget: cutBudget,
      },
    },
  ];

  const daysUntilEvent = diffDays(today, input.eventDate);
  if (daysUntilEvent > 2) {
    const compressedDays = Math.max(1, Math.floor(daysUntilEvent * 0.5));
    const compressedEventDate = utcDayToIsoDate(
      parseIsoDateToUtcDay(today) + compressedDays
    );
    scenarioSpecs.push({
      id: "compressed-timeline",
      label: "Compressed Timeline (-50% days remaining)",
      mutatedInput: {
        ...input,
        eventDate: compressedEventDate,
      },
    });
  }

  return scenarioSpecs.map((spec) =>
    evaluateScenario(
      spec.id,
      spec.label,
      spec.mutatedInput,
      plan,
      taskGraph,
      today,
      baselineBlockingCount,
      baselineSignatures,
      baselineViolatedRules
    )
  );
}
