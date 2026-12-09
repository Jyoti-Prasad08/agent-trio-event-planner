import { describe, expect, it } from "vitest";
import { runDevilsAdvocate } from "../../src/lib/agents/devilsAdvocate";
import { runMastermind } from "../../src/lib/agents/mastermind";
import { runAgentTrio } from "../../src/lib/agents/orchestrator";
import { groupBlockingViolationsByStep } from "../../src/lib/agents/orchestratorHelpers";
import { createRulesTeam } from "../../src/lib/agents/rulesTeam";
import { withFallback } from "../../src/lib/agents/withFallback";
import { executeWorkhorseSteps } from "../../src/lib/agents/workhorse";
import { getViolationsForStep } from "../../src/lib/agents/workhorseHelpers";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import type { EventInput, TaskGraph, Violation } from "../../src/lib/core/schemas";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../../src/lib/llm/types";

const TODAY = "2026-12-09";

function mustGet<T>(value: T | undefined | null, label = "value"): T {
  if (value === undefined || value === null) {
    throw new Error(`Expected ${label} to be defined`);
  }
  return value;
}

const INPUT: EventInput = {
  eventType: "Tech Workshop",
  eventDate: "2026-12-23",
  budget: 35000,
  guestCount: 50,
  venueType: "indoor",
  notes: "Projector",
};

const VALID_GRAPH: TaskGraph = {
  steps: [
    {
      id: "s1",
      title: "Budget",
      assignedTo: "workhorse",
      deliverable: "budget",
      dependsOn: [],
      priority: "critical",
      constraints: ["Cap 35000"],
    },
    {
      id: "s2",
      title: "Schedule",
      assignedTo: "workhorse",
      deliverable: "schedule",
      dependsOn: [],
      priority: "high",
      constraints: ["No overlaps"],
    },
    {
      id: "s3",
      title: "Checklist",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["s1", "s2"],
      priority: "high",
      constraints: ["Safety"],
    },
    {
      id: "s4",
      title: "Audit",
      assignedTo: "devils_advocate",
      deliverable: "audit",
      dependsOn: ["s1", "s2", "s3"],
      priority: "critical",
      constraints: ["Audit"],
    },
  ],
};

describe("Agent modules coverage: Mastermind DAG retry, DA firewall, workhorse helpers, withFallback", () => {
  it("retries Mastermind on cyclic DAG and fails after 2 invalid attempts", async () => {
    let pass = 0;
    const cyclicGraph: TaskGraph = {
      steps: [
        {
          id: "s1",
          title: "Cycle",
          assignedTo: "workhorse",
          deliverable: "budget",
          dependsOn: ["s1"],
          priority: "critical",
          constraints: ["c1"],
        },
      ],
    };
    const retryClient: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        pass += 1;
        return Promise.resolve({
          ok: true,
          data: (pass === 1 ? cyclicGraph : VALID_GRAPH) as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };

    const recovered = await runMastermind({
      client: retryClient,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
    });
    expect(recovered.ok).toBe(true);

    const alwaysCyclic: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        return Promise.resolve({
          ok: true,
          data: cyclicGraph as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };
    const failed = await runMastermind({
      client: alwaysCyclic,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.reason).toBe("invalid_task_graph_dag");
  });

  it("drops ungrounded empty-itemIds DA findings and handles audit fallback in withFallback", async () => {
    const { plan } = generateFallbackPlan(INPUT, TODAY);
    const daClient: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        return Promise.resolve({
          ok: true,
          data: {
            verdict: "reject",
            findings: [
              {
                id: "f-bad",
                severity: "warning",
                category: "logistics",
                targetStepId: "s2",
                itemIds: [],
                issue: "General note.",
                evidence: "Some text.",
                suggestedFix: "Do better.",
              },
              {
                id: "f-good",
                severity: "warning",
                category: "logistics",
                targetStepId: "s2",
                itemIds: [],
                issue: "Missing signage desk at hall entrance.",
                evidence: "No signage item found.",
                suggestedFix: "Add signage task.",
              },
            ],
          } as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };

    const daRes = await runDevilsAdvocate({
      client: daClient,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: VALID_GRAPH,
      plan,
      deterministicViolations: [],
    });
    expect(daRes.ok).toBe(true);
    if (daRes.ok) {
      expect(daRes.firewallDroppedCount).toBe(1);
      expect(daRes.survivingFindings).toHaveLength(1);
    }

    // Audit failure in withFallback triggers mixed mode preserving AI deliverables
    const rulesTeam = createRulesTeam();
    const auditFailingTeam = withFallback(
      {
        mode: "trio",
        planTaskGraph: () =>
          Promise.resolve({
            ok: true,
            taskGraph: VALID_GRAPH,
            layers: [],
            attempts: 1,
            modelUsed: "m",
          }),
        executeSteps: (p) => rulesTeam.executeSteps(p),
        auditPlan: () =>
          Promise.resolve({ ok: false, reason: "unavailable_503", message: "503", attempts: 2 }),
      },
      rulesTeam
    );

    const mixedAudit = await runAgentTrio({
      input: INPUT,
      today: TODAY,
      team: auditFailingTeam,
      fallbackTeam: rulesTeam,
    });
    expect(mixedAudit.mode).toBe("mixed");
    expect(mixedAudit.roundTraces[0]?.fallbackStepIds).toEqual(["s4"]);
  });

  it("covers workhorseHelpers, rulesTeam selective existingPlan merge, and orchestratorHelpers category routing", async () => {
    const v1: Violation = {
      id: "v1",
      severity: "blocking",
      rule: "BUDGET_OVER_CAP",
      category: "budget",
      targetStepId: "unknown-step",
      itemIds: [],
      message: "Over",
      suggestedFix: "Fix",
      source: "verifier",
    };
    const v2: Violation = { ...v1, id: "v2", category: "schedule" };
    expect(getViolationsForStep([v1], "unknown-step")).toHaveLength(1);
    expect(getViolationsForStep({ "unknown-step": [v1] }, "unknown-step")).toHaveLength(1);
    expect(getViolationsForStep(undefined, "s1")).toEqual([]);

    const grouped = groupBlockingViolationsByStep([v1, v2], VALID_GRAPH);
    expect(grouped.orderedStepIds).toEqual(["s1", "s2"]);

    const rulesTeam = createRulesTeam();
    const { plan } = generateFallbackPlan(INPUT, TODAY);
    const merged = await rulesTeam.executeSteps({
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: VALID_GRAPH,
      stepIdsToRun: ["s1", "s2", "s3"],
      existingPlan: plan,
    });
    expect(merged.ok).toBe(true);

    // Invalid DAG passed to withFallback delegates to primaryTeam
    const badTeam = withFallback(
      {
        mode: "trio",
        planTaskGraph: (p) => rulesTeam.planTaskGraph(p),
        executeSteps: () =>
          Promise.resolve({
            ok: false,
            reason: "invalid_task_graph_dag",
            message: "bad",
            attempts: 0,
          }),
        auditPlan: (p) => rulesTeam.auditPlan(p),
      },
      rulesTeam
    );
    const badRes = await badTeam.executeSteps({
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: { steps: [{ ...mustGet(VALID_GRAPH.steps[0], "step 0"), dependsOn: ["s1"] }] },
      stepIdsToRun: ["s1"],
    });
    expect(badRes.ok).toBe(false);
  });

  it("falls back to Track A when all Workhorse steps fail in withFallback", async () => {
    const alwaysFailWorkhorse: LlmClient = {
      generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
        if (params.systemInstruction?.includes("You are Mastermind")) {
          return Promise.resolve({
            ok: true,
            data: VALID_GRAPH as unknown as T,
            modelUsed: "mock",
            attempts: 1,
            latencyMs: 1,
          });
        }
        return Promise.resolve({
          ok: false,
          reason: "unavailable_503",
          message: "503",
          attempts: 2,
          latencyMs: 1,
        });
      },
    };
    const rulesTeam = createRulesTeam();
    const wrapped = withFallback(
      {
        mode: "trio",
        planTaskGraph: (p) => runMastermind({ client: alwaysFailWorkhorse, ...p }),
        executeSteps: () =>
          Promise.resolve({ ok: false, reason: "unavailable_503", message: "503", attempts: 2 }),
        auditPlan: (p) => rulesTeam.auditPlan(p),
      },
      rulesTeam
    );

    const res = await runAgentTrio({
      input: INPUT,
      today: TODAY,
      team: wrapped,
      fallbackTeam: rulesTeam,
    });
    expect(res.mode).toBe("fallback_track_a");

    // Default fallback when neither team nor client is supplied, plus blocking fallback trace
    const directRules = await runAgentTrio({ input: INPUT, today: TODAY });
    expect(directRules.mode).toBe("fallback_track_a");
    const blockedFallback = await runAgentTrio({
      input: INPUT,
      today: TODAY,
      simulateOutage: true,
      fallbackTeam: {
        ...rulesTeam,
        executeSteps: async (p) => {
          const base = await rulesTeam.executeSteps(p);
          if (!base.ok) return base;
          return {
            ...base,
            plan: {
              ...base.plan,
              budget: [
                { id: "bud-over", category: "Venue", allocated: 999_999, rationale: "Over" },
              ],
            },
          };
        },
      },
    });
    expect(blockedFallback.mode).toBe("fallback_track_a");
    expect(blockedFallback.converged).toBe(false);

    // groupBlockingViolationsByStep with non-budget/schedule category and graph without workhorse steps
    const safetyV: Violation = {
      id: "vs",
      severity: "blocking",
      rule: "CHECKLIST_SAFETY_FIRST_AID",
      category: "safety",
      targetStepId: "nonexistent",
      itemIds: [],
      message: "Missing first aid",
      suggestedFix: "Add",
      source: "verifier",
    };
    expect(groupBlockingViolationsByStep([safetyV], VALID_GRAPH).orderedStepIds).toEqual(["s3"]);
    expect(
      groupBlockingViolationsByStep([safetyV], {
        steps: [mustGet(VALID_GRAPH.steps[3], "step 3")],
      }).orderedStepIds
    ).toEqual([]);

    // DA dedup + empty-evidence + unknown step drop
    const { plan } = generateFallbackPlan(INPUT, TODAY);
    const daDupClient: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        return Promise.resolve({
          ok: true,
          data: {
            verdict: "reject",
            findings: [
              {
                id: "f1",
                severity: "warning",
                category: "budget",
                targetStepId: "nonexistent",
                itemIds: [mustGet(plan.budget[0], "budget 0").id],
                issue: "Bad step",
                evidence: "e1",
                suggestedFix: "fix1",
              },
              {
                id: "f2",
                severity: "warning",
                category: "budget",
                targetStepId: "s1",
                itemIds: [mustGet(plan.budget[0], "budget 0").id],
                issue: "First",
                evidence: "   ",
                suggestedFix: "fix2",
              },
              {
                id: "f3",
                severity: "warning",
                category: "budget",
                targetStepId: "s1",
                itemIds: [mustGet(plan.budget[0], "budget 0").id],
                issue: "Duplicate",
                evidence: "e3",
                suggestedFix: "fix3",
              },
            ],
          } as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };
    const daDedup = await runDevilsAdvocate({
      client: daDupClient,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: VALID_GRAPH,
      plan,
      deterministicViolations: [],
    });
    expect(daDedup.ok && daDedup.survivingFindings).toHaveLength(2);
    expect(daDedup.ok && daDedup.mergedViolations).toHaveLength(1);

    // Workhorse fallback [0] match and resolutions merge
    const whResClient: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        return Promise.resolve({
          ok: true,
          data: {
            stepResults: [
              {
                stepId: "different-step",
                budget: plan.budget,
                resolutions: [{ violationId: "v1", change: "Fixed budget" }],
              },
            ],
          } as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };
    const whOut = await executeWorkhorseSteps({
      client: whResClient,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: VALID_GRAPH,
      stepIdsToRun: ["s1"],
    });
    expect(whOut.ok && whOut.resolutions).toHaveLength(1);

    // Multi-step same deliverable + empty incoming list
    const multiChecklistGraph: TaskGraph = {
      steps: [
        mustGet(VALID_GRAPH.steps[0], "step 0"),
        mustGet(VALID_GRAPH.steps[1], "step 1"),
        mustGet(VALID_GRAPH.steps[2], "step 2"),
        {
          id: "s3b",
          title: "Checklist 2",
          assignedTo: "workhorse",
          deliverable: "checklist",
          dependsOn: ["s3"],
          priority: "normal",
          constraints: ["More"],
        },
        {
          id: "s4",
          title: "Audit",
          assignedTo: "devils_advocate",
          deliverable: "audit",
          dependsOn: ["s1", "s2", "s3", "s3b"],
          priority: "critical",
          constraints: ["Audit"],
        },
      ],
    };
    const emptyChecklistClient: LlmClient = {
      generateStructured<T>(): Promise<LlmCallResult<T>> {
        return Promise.resolve({
          ok: true,
          data: { stepResults: [{ stepId: "s3b", checklist: [] }] } as unknown as T,
          modelUsed: "mock",
          attempts: 1,
          latencyMs: 1,
        });
      },
    };
    const multiOut = await executeWorkhorseSteps({
      client: emptyChecklistClient,
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: multiChecklistGraph,
      stepIdsToRun: ["s3b"],
      existingPlan: plan,
    });
    expect(multiOut.ok && multiOut.plan.checklist.length).toBe(plan.checklist.length);

    // withFallback when both primaryTeam.auditPlan and fallbackTeam.auditPlan fail
    const bothAuditFail = withFallback(
      {
        ...rulesTeam,
        auditPlan: () =>
          Promise.resolve({ ok: false, reason: "unavailable_503", message: "p-fail", attempts: 1 }),
      },
      {
        ...rulesTeam,
        auditPlan: () =>
          Promise.resolve({ ok: false, reason: "unknown_error", message: "f-fail", attempts: 0 }),
      }
    );
    const auditFailRes = await bothAuditFail.auditPlan({
      input: INPUT,
      archetype: "workshop",
      today: TODAY,
      taskGraph: VALID_GRAPH,
      plan,
      deterministicViolations: [],
    });
    expect(auditFailRes.ok).toBe(false);
  });
});
