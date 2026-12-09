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
  DEVILS_ADVOCATE_SYSTEM_PROMPT,
  buildSharedContextBlock,
  serializePlanCompactForAudit,
  serializeStepsForAudit,
  serializeVerifierViolationsForAudit,
} from "./prompts";

const MISSING_ITEM_EVIDENCE_PATTERNS: readonly RegExp[] = [
  /\b(missing|lack(?:s|ing)?|no\s+|absent|omit(?:ted|s)?|without|unaddressed|gap|forgot)\b/i,
  /\bnot\s+(?:covered|included|present|addressed|specified|assigned)\b/i,
];

interface FirewallResult {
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
  abortSignal?: AbortSignal | undefined;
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
      fallbackStepIds?: string[] | undefined;
    }
  | {
      ok: false;
      reason: LlmFailureReason;
      message: string;
      attempts: number;
    };

function isFindingGrounded(
  finding: DevilsAdvocateFinding,
  validStepIds: ReadonlySet<string>,
  validItemIds: ReadonlySet<string>
): boolean {
  if (!validStepIds.has(finding.targetStepId)) {
    return false;
  }
  if (finding.itemIds.length === 0) {
    const combined = `${finding.issue} ${finding.evidence} ${finding.suggestedFix}`;
    return MISSING_ITEM_EVIDENCE_PATTERNS.some((p) => p.test(combined));
  }
  return finding.itemIds.every((id) => validItemIds.has(id));
}

/**
 * Pure deterministic firewall for Devil's Advocate findings.
 */
function applyDevilsAdvocateFirewall(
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
    if (isFindingGrounded(finding, validStepIds, validItemIds)) {
      survivingFindings.push(finding);
    } else {
      droppedFindings.push(finding);
    }
  }
  return {
    survivingFindings,
    droppedFindings,
    firewallDroppedCount: droppedFindings.length,
  };
}

function buildCitationSignature(rule: string, targetStepId: string, itemIds: string[]): string {
  return `${rule.toUpperCase()}::${targetStepId}::${[...itemIds].sort((a, b) => a.localeCompare(b)).join(",")}`;
}

function convertFindingToViolation(
  finding: DevilsAdvocateFinding,
  usedIds: Set<string>
): Violation {
  const baseId = `da-${finding.id}`;
  let uniqueId = baseId;
  let suffix = 2;
  while (usedIds.has(uniqueId)) {
    uniqueId = `${baseId}-${String(suffix)}`;
    suffix += 1;
  }
  usedIds.add(uniqueId);
  const ev = finding.evidence.trim();
  return {
    id: uniqueId,
    severity: finding.severity,
    rule: `DA_${finding.category.toUpperCase()}`,
    category: finding.category,
    targetStepId: finding.targetStepId,
    itemIds: [...finding.itemIds],
    message: ev.length > 0 ? `${finding.issue} (Evidence: ${ev})` : finding.issue,
    suggestedFix: finding.suggestedFix,
    source: "devils_advocate",
  };
}

/**
 * Monotonically merges deterministic verifier violations with firewall-validated
 * Devil's Advocate findings.
 */
function mergeViolationsMonotonically(
  deterministicViolations: Violation[],
  survivingFindings: DevilsAdvocateFinding[]
): Violation[] {
  const merged: Violation[] = deterministicViolations.map((v) => ({
    ...v,
    itemIds: [...v.itemIds],
  }));
  const usedIds = new Set<string>(merged.map((v) => v.id));
  const seen = new Set<string>(
    merged.map((v) => buildCitationSignature(v.rule, v.targetStepId, v.itemIds))
  );

  for (const finding of survivingFindings) {
    const sig = buildCitationSignature(
      `DA_${finding.category.toUpperCase()}`,
      finding.targetStepId,
      finding.itemIds
    );
    if (!seen.has(sig)) {
      seen.add(sig);
      merged.push(convertFindingToViolation(finding, usedIds));
    }
  }
  return merged;
}

function buildDevilsAdvocatePrompt(params: RunDevilsAdvocateParams): string {
  const shared = buildSharedContextBlock(params.input, params.archetype, params.today);
  return [
    shared,
    "",
    "TASK GRAPH STEPS (use these exact ids for targetStepId):",
    JSON.stringify(serializeStepsForAudit(params.taskGraph), null, 2),
    "",
    "CURRENT PLAN (compact; cite only existing item ids):",
    JSON.stringify(serializePlanCompactForAudit(params.plan), null, 2),
    "",
    "VERIFIER_VIOLATIONS (authoritative, read-only — do not dispute or repeat):",
    JSON.stringify(serializeVerifierViolationsForAudit(params.deterministicViolations), null, 2),
    "",
    "Audit this plan for realism, missing safety/logistics items, lead-time risks, and single points of failure. Return at most 6 findings.",
  ].join("\n");
}

function finalizeAuditSuccess(
  params: RunDevilsAdvocateParams,
  data: { verdict: "approve" | "reject"; findings: DevilsAdvocateFinding[] },
  attempts: number
): DevilsAdvocateResult {
  const firewall = applyDevilsAdvocateFirewall(data.findings, params.taskGraph, params.plan);
  const mergedViolations = mergeViolationsMonotonically(
    params.deterministicViolations,
    firewall.survivingFindings
  );
  return {
    verdict: data.verdict,
    ok: true,
    llmFindingCount: data.findings.length,
    firewallDroppedCount: firewall.firewallDroppedCount,
    survivingFindings: firewall.survivingFindings,
    mergedViolations,
    attempts,
  };
}

/**
 * Runs the Devil's Advocate adversarial audit, filters findings through the
 * deterministic citation firewall, and monotonically merges them with verifier violations.
 */
export async function runDevilsAdvocate(
  params: RunDevilsAdvocateParams
): Promise<DevilsAdvocateResult> {
  const llmResult = await params.client.generateStructured({
    systemInstruction: DEVILS_ADVOCATE_SYSTEM_PROMPT,
    prompt: buildDevilsAdvocatePrompt(params),
    schema: DevilsAdvocateResponseSchema,
    temperature: 0.2,
    abortSignal: params.abortSignal,
  });
  if (!llmResult.ok) {
    const { reason, message, attempts } = llmResult;
    return { ok: false, reason, message, attempts };
  }
  return finalizeAuditSuccess(params, llmResult.data, llmResult.attempts);
}
