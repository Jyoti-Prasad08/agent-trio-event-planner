import {
  type Archetype,
  type DevilsAdvocateFinding,
  DevilsAdvocateResponseSchema,
  type EventInput,
  type Plan,
  type TaskGraph,
  type Violation,
} from "../core/schemas";
import type { LlmClient, LlmFailureReason } from "../llm/types";
import {
  buildSharedContextBlock,
  DEVILS_ADVOCATE_SYSTEM_PROMPT,
  serializePlanCompactForAudit,
  serializeStepsForAudit,
  serializeVerifierViolationsForAudit,
} from "./prompts";

const MISSING_ITEM_EVIDENCE_REGEX =
  /\b(missing|lack(?:s|ing)?|no\s+|absent|omit(?:ted|s)?|without|unaddressed|gap|forgot|not\s+(?:covered|included|present|addressed|specified|assigned))\b/i;

export interface FirewallResult {
  survivingFindings: DevilsAdvocateFinding[];
  droppedFindings: DevilsAdvocateFinding[];
  firewallDroppedCount: number;
}

export interface RunDevilsAdvocateParams {
  client: LlmClient;
  input: EventInput;
  archetype: Archetype;
  today: string;
  taskGraph: TaskGraph;
  plan: Plan;
  deterministicViolations: Violation[];
}

export type DevilsAdvocateResult =
  | {
      ok: true;
      verdict: "approve" | "reject";
      llmFindingCount: number;
      firewallDroppedCount: number;
      survivingFindings: DevilsAdvocateFinding[];
      mergedViolations: Violation[];
      attempts: number;
    }
  | {
      ok: false;
      reason: LlmFailureReason;
      message: string;
      attempts: number;
    };

/**
 * Pure deterministic firewall for Devil's Advocate findings.
 * Drops any finding whose targetStepId does not exist in taskGraph,
 * whose itemIds cite non-existent IDs in the plan, or that uses empty itemIds
 * without describing a genuinely missing item.
 */
export function applyDevilsAdvocateFirewall(
  findings: DevilsAdvocateFinding[],
  taskGraph: TaskGraph,
  plan: Plan
): FirewallResult {
  const validStepIds = new Set<string>(taskGraph.steps.map((s) => s.id));
  const validItemIds = new Set<string>([
    ...plan.schedule.map((item) => item.id),
    ...plan.budget.map((item) => item.id),
    ...plan.checklist.map((item) => item.id),
  ]);

  const survivingFindings: DevilsAdvocateFinding[] = [];
  const droppedFindings: DevilsAdvocateFinding[] = [];

  for (const finding of findings) {
    if (!validStepIds.has(finding.targetStepId)) {
      droppedFindings.push(finding);
      continue;
    }

    if (finding.itemIds.length === 0) {
      const combinedText = `${finding.issue} ${finding.evidence} ${finding.suggestedFix}`;
      if (!MISSING_ITEM_EVIDENCE_REGEX.test(combinedText)) {
        droppedFindings.push(finding);
        continue;
      }
      survivingFindings.push(finding);
      continue;
    }

    const allIdsExist = finding.itemIds.every((id) => validItemIds.has(id));
    if (!allIdsExist) {
      droppedFindings.push(finding);
      continue;
    }

    survivingFindings.push(finding);
  }

  return {
    survivingFindings,
    droppedFindings,
    firewallDroppedCount: droppedFindings.length,
  };
}

function buildCitationSignature(
  rule: string,
  targetStepId: string,
  itemIds: string[]
): string {
  const sortedIds = [...itemIds].sort().join(",");
  return `${rule.toUpperCase()}::${targetStepId}::${sortedIds}`;
}

function convertFindingToViolation(
  finding: DevilsAdvocateFinding,
  usedIds: Set<string>
): Violation {
  const baseId = `da-${finding.id}`;
  let uniqueId = baseId;
  let suffix = 2;
  while (usedIds.has(uniqueId)) {
    uniqueId = `${baseId}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(uniqueId);

  const evidenceTrimmed = finding.evidence.trim();
  const message =
    evidenceTrimmed.length > 0
      ? `${finding.issue} (Evidence: ${evidenceTrimmed})`
      : finding.issue;

  return {
    id: uniqueId,
    severity: finding.severity,
    rule: `DA_${finding.category.toUpperCase()}`,
    category: finding.category,
    targetStepId: finding.targetStepId,
    itemIds: [...finding.itemIds],
    message,
    suggestedFix: finding.suggestedFix,
    source: "devils_advocate",
  };
}

/**
 * Monotonically merges deterministic verifier violations with firewall-validated
 * Devil's Advocate findings. Deterministic violations are strictly immutable and
 * can never be removed or downgraded.
 */
export function mergeViolationsMonotonically(
  deterministicViolations: Violation[],
  survivingFindings: DevilsAdvocateFinding[]
): Violation[] {
  const merged: Violation[] = deterministicViolations.map((v) => ({
    ...v,
    itemIds: [...v.itemIds],
  }));

  const usedIds = new Set<string>(merged.map((v) => v.id));
  const seenSignatures = new Set<string>(
    merged.map((v) => buildCitationSignature(v.rule, v.targetStepId, v.itemIds))
  );

  for (const finding of survivingFindings) {
    const candidateRule = `DA_${finding.category.toUpperCase()}`;
    const signature = buildCitationSignature(
      candidateRule,
      finding.targetStepId,
      finding.itemIds
    );
    if (seenSignatures.has(signature)) {
      continue;
    }
    seenSignatures.add(signature);
    merged.push(convertFindingToViolation(finding, usedIds));
  }

  return merged;
}

function buildDevilsAdvocatePrompt(params: {
  sharedContext: string;
  taskGraph: TaskGraph;
  plan: Plan;
  deterministicViolations: Violation[];
}): string {
  const compactPlan = serializePlanCompactForAudit(params.plan);
  const compactSteps = serializeStepsForAudit(params.taskGraph);
  const compactViolations = serializeVerifierViolationsForAudit(
    params.deterministicViolations
  );

  return [
    params.sharedContext,
    "",
    "TASK GRAPH STEPS (use these exact ids for targetStepId):",
    JSON.stringify(compactSteps, null, 2),
    "",
    "CURRENT PLAN (compact; cite only existing item ids):",
    JSON.stringify(compactPlan, null, 2),
    "",
    "VERIFIER_VIOLATIONS (authoritative, read-only — do not dispute or repeat):",
    JSON.stringify(compactViolations, null, 2),
    "",
    "Audit this plan for realism, missing safety/logistics items, lead-time risks, and single points of failure. Return at most 6 findings.",
  ].join("\n");
}

/**
 * Runs the Devil's Advocate adversarial audit, filters findings through the
 * deterministic citation firewall, and monotonically merges them with
 * authoritative deterministic verifier violations.
 */
export async function runDevilsAdvocate(
  params: RunDevilsAdvocateParams
): Promise<DevilsAdvocateResult> {
  const sharedContext = buildSharedContextBlock(
    params.input,
    params.archetype,
    params.today
  );
  const prompt = buildDevilsAdvocatePrompt({
    sharedContext,
    taskGraph: params.taskGraph,
    plan: params.plan,
    deterministicViolations: params.deterministicViolations,
  });

  const llmResult = await params.client.generateStructured({
    systemInstruction: DEVILS_ADVOCATE_SYSTEM_PROMPT,
    prompt,
    schema: DevilsAdvocateResponseSchema,
    temperature: 0.2,
  });

  if (!llmResult.ok) {
    return {
      ok: false,
      reason: llmResult.reason,
      message: llmResult.message,
      attempts: llmResult.attempts,
    };
  }

  const firewall = applyDevilsAdvocateFirewall(
    llmResult.data.findings,
    params.taskGraph,
    params.plan
  );
  const mergedViolations = mergeViolationsMonotonically(
    params.deterministicViolations,
    firewall.survivingFindings
  );

  return {
    ok: true,
    verdict: llmResult.data.verdict,
    llmFindingCount: llmResult.data.findings.length,
    firewallDroppedCount: firewall.firewallDroppedCount,
    survivingFindings: firewall.survivingFindings,
    mergedViolations,
    attempts: llmResult.attempts,
  };
}
