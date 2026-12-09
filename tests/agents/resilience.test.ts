import { describe, expect, it } from "vitest";
import { createGeminiTeam } from "../../src/lib/agents/geminiTeam";
import { runAgentTrio } from "../../src/lib/agents/orchestrator";
import { createRulesTeam } from "../../src/lib/agents/rulesTeam";
import { withFallback } from "../../src/lib/agents/withFallback";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import { type EventInput, PlanResultSchema } from "../../src/lib/core/schemas";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../../src/lib/llm/types";

const TODAY = "2026-12-09";

const SAMPLE_INPUT: EventInput = {
  eventType: "Community Tech Meetup",
  eventDate: "2026-12-23",
  budget: 45000,
  guestCount: 60,
  venueType: "indoor",
  notes: "Projector, snacks, and first-aid kit",
};

function okLlm<T>(data: T): LlmCallResult<T> {
  return {
    ok: true,
    data,
    modelUsed: "mock-gemini",
    attempts: 1,
    latencyMs: 3,
  };
}

describe("Agent Trio resilience: mixed fallback and hard run deadline", () => {
  it("produces mode: 'mixed' when Workhorse checklist fails with 503 while preserving AI budget & schedule", async () => {
    const { plan: basePlan } = generateFallbackPlan(SAMPLE_INPUT, TODAY);
    const aiBudget = [
      {
        id: "bud-ai-venue",
        category: "AI Custom Auditorium Hall",
        allocated: 20000,
        rationale: "AI-selected venue budget",
      },
      {
        id: "bud-ai-catering",
        category: "AI Custom Tea & Snacks",
        allocated: 20000,
        rationale: "AI-selected snacks budget",
      },
      {
        id: "bud-ai-contingency",
        category: "Contingency Reserve",
        allocated: 5000,
        rationale: "11% contingency reserve",
      },
    ];
    const aiSchedule = basePlan.schedule.map((item, idx) =>
      idx === 1 ? { ...item, title: "AI Keynote & Live Demo" } : item
    );

    const flakyClient: LlmClient = {
      generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
        if (params.systemInstruction?.includes("You are Mastermind")) {
          return Promise.resolve(
            okLlm({
              steps: [
                {
                  id: "s1",
                  title: "Budget",
                  assignedTo: "workhorse",
                  deliverable: "budget",
                  dependsOn: [],
                  priority: "critical",
                  constraints: ["Cap 45000"],
                },
                {
                  id: "s2",
                  title: "Schedule",
                  assignedTo: "workhorse",
                  deliverable: "schedule",
                  dependsOn: [],
                  priority: "high",
                  constraints: ["Setup included"],
                },
                {
                  id: "s3",
                  title: "Checklist",
                  assignedTo: "workhorse",
                  deliverable: "checklist",
                  dependsOn: ["s1", "s2"],
                  priority: "high",
                  constraints: ["Safety tasks"],
                },
                {
                  id: "s4",
                  title: "Audit",
                  assignedTo: "devils_advocate",
                  deliverable: "audit",
                  dependsOn: ["s1", "s2", "s3"],
                  priority: "critical",
                  constraints: ["Audit all"],
                },
              ],
            } as T)
          );
        }

        if (params.systemInstruction?.includes("You are Workhorse")) {
          if (params.prompt.includes('"stepId": "s1"')) {
            return Promise.resolve(
              okLlm({ stepResults: [{ stepId: "s1", budget: aiBudget }] } as T)
            );
          }
          if (params.prompt.includes('"stepId": "s2"')) {
            return Promise.resolve(
              okLlm({ stepResults: [{ stepId: "s2", schedule: aiSchedule }] } as T)
            );
          }
          // Checklist step s3 fails with 503
          return Promise.resolve({
            ok: false,
            reason: "unavailable_503",
            message: "Simulated 503 on checklist step",
            attempts: 3,
            latencyMs: 10,
          });
        }

        return Promise.resolve(okLlm({ verdict: "approve", findings: [] } as T));
      },
    };

    const rulesTeam = createRulesTeam();
    const mixedTeam = withFallback(createGeminiTeam(flakyClient), rulesTeam);
    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      team: mixedTeam,
      fallbackTeam: rulesTeam,
      maxRounds: 3,
    });

    const parsed = PlanResultSchema.parse(result);
    expect(parsed.mode).toBe("mixed");
    expect(parsed.converged).toBe(true);
    // Successful AI budget and schedule steps are preserved
    expect(parsed.plan.budget[0]?.category).toBe("AI Custom Auditorium Hall");
    expect(parsed.plan.schedule[1]?.title).toBe("AI Keynote & Live Demo");
    // Failed checklist step fell back to Track A and was recorded in RoundTrace
    expect(parsed.plan.checklist.length).toBeGreaterThan(0);
    expect(parsed.roundTraces[0]?.fallbackUsed).toBe(true);
    expect(parsed.roundTraces[0]?.fallbackStepIds).toEqual(["s3"]);
  });

  it("aborts cleanly at runDeadlineMs: 50 when LLM hangs, recording deadlineExceeded: true", async () => {
    const slowClient: LlmClient = {
      generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
        return new Promise((resolve) => {
          const timer = setTimeout(() => {
            resolve({
              ok: false,
              reason: "timeout",
              message: "Very slow call completed",
              attempts: 1,
              latencyMs: 5000,
            });
          }, 5_000);
          params.abortSignal?.addEventListener(
            "abort",
            () => {
              clearTimeout(timer);
              resolve({
                ok: false,
                reason: "timeout",
                message: "Aborted by run deadline",
                attempts: 1,
                latencyMs: 50,
              });
            },
            { once: true }
          );
        });
      },
    };

    const startedAt = Date.now();
    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client: slowClient,
      runDeadlineMs: 50,
    });
    const elapsedMs = Date.now() - startedAt;

    const parsed = PlanResultSchema.parse(result);
    expect(elapsedMs).toBeLessThan(1_000);
    expect(parsed.roundTraces.some((t) => t.deadlineExceeded === true)).toBe(true);
    expect(parsed.plan.schedule.length).toBeGreaterThan(0);
    expect(parsed.plan.budget.length).toBeGreaterThan(0);
    expect(parsed.plan.checklist.length).toBeGreaterThan(0);
  });

  it("preserves best AI plan so far when runDeadlineMs expires mid-rework loop", async () => {
    const { plan: basePlan } = generateFallbackPlan(SAMPLE_INPUT, TODAY);
    let round1Done = false;
    const mockWorkhorseMidLoop = <T>(prompt: string): Promise<LlmCallResult<T>> => {
      if (prompt.includes("REWORK MODE")) {
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              ok: false,
              reason: "timeout",
              message: "Rework timed out",
              attempts: 1,
              latencyMs: 5000,
            });
          }, 5_000);
        });
      }
      if (prompt.includes('"stepId": "s1"')) {
        return Promise.resolve(
          okLlm({
            stepResults: [
              {
                stepId: "s1",
                budget: [
                  {
                    id: "bud-ai-preserved",
                    category: "Preserved AI Budget",
                    allocated: 40000,
                    rationale: "Draft 1 budget",
                  },
                  {
                    id: "bud-contingency",
                    category: "Contingency Reserve",
                    allocated: 5000,
                    rationale: "Reserve",
                  },
                ],
              },
            ],
          } as T)
        );
      }
      if (prompt.includes('"stepId": "s2"')) {
        return Promise.resolve(
          okLlm({ stepResults: [{ stepId: "s2", schedule: basePlan.schedule }] } as T)
        );
      }
      return Promise.resolve(
        okLlm({ stepResults: [{ stepId: "s3", checklist: basePlan.checklist }] } as T)
      );
    };

    const midLoopSlowClient: LlmClient = {
      generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
        if (params.systemInstruction?.includes("You are Mastermind")) {
          return Promise.resolve(
            okLlm({
              steps: [
                {
                  id: "s1",
                  title: "Budget",
                  assignedTo: "workhorse",
                  deliverable: "budget",
                  dependsOn: [],
                  priority: "critical",
                  constraints: ["Stay under cap"],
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
            } as T)
          );
        }

        if (params.systemInstruction?.includes("You are Workhorse")) {
          return mockWorkhorseMidLoop(params.prompt);
        }

        // Round 1 Devil's Advocate returns a blocking finding to trigger rework
        if (!round1Done) {
          round1Done = true;
          return Promise.resolve(
            okLlm({
              verdict: "reject",
              findings: [
                {
                  id: "f1",
                  severity: "blocking",
                  category: "budget",
                  targetStepId: "s1",
                  itemIds: ["bud-ai-preserved"],
                  issue: "Break out catering separately from venue.",
                  evidence: "bud-ai-preserved allocated 40000.",
                  suggestedFix: "Split bud-ai-preserved into venue and snacks.",
                },
              ],
            } as T)
          );
        }
        return Promise.resolve(okLlm({ verdict: "approve", findings: [] } as T));
      },
    };

    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client: midLoopSlowClient,
      maxRounds: 3,
      runDeadlineMs: 80,
    });

    const parsed = PlanResultSchema.parse(result);
    expect(parsed.mode).toBe("trio");
    expect(parsed.plan.budget[0]?.id).toBe("bud-ai-preserved");
    expect(parsed.roundTraces.some((t) => t.deadlineExceeded === true)).toBe(true);
  });

  it("finalizes Round 1 deterministically when deadline expires during initial Devil's Advocate audit", async () => {
    const { plan: basePlan } = generateFallbackPlan(SAMPLE_INPUT, TODAY);
    const slowAuditClient: LlmClient = {
      generateStructured<T>(params: GenerateStructuredParams<T>): Promise<LlmCallResult<T>> {
        if (params.systemInstruction?.includes("You are Mastermind")) {
          return Promise.resolve(
            okLlm({
              steps: [
                {
                  id: "s1",
                  title: "Budget",
                  assignedTo: "workhorse",
                  deliverable: "budget",
                  dependsOn: [],
                  priority: "critical",
                  constraints: ["Cap"],
                },
                {
                  id: "s2",
                  title: "Schedule",
                  assignedTo: "workhorse",
                  deliverable: "schedule",
                  dependsOn: [],
                  priority: "high",
                  constraints: ["Times"],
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
            } as T)
          );
        }
        if (params.systemInstruction?.includes("You are Workhorse")) {
          if (params.prompt.includes('"stepId": "s1"')) {
            return Promise.resolve(
              okLlm({ stepResults: [{ stepId: "s1", budget: basePlan.budget }] } as T)
            );
          }
          if (params.prompt.includes('"stepId": "s2"')) {
            return Promise.resolve(
              okLlm({ stepResults: [{ stepId: "s2", schedule: basePlan.schedule }] } as T)
            );
          }
          return Promise.resolve(
            okLlm({ stepResults: [{ stepId: "s3", checklist: basePlan.checklist }] } as T)
          );
        }
        // Devil's Advocate hangs past runDeadlineMs
        return new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              ok: false,
              reason: "timeout",
              message: "DA slow",
              attempts: 1,
              latencyMs: 5000,
            });
          }, 5_000);
        });
      },
    };

    const res = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client: slowAuditClient,
      runDeadlineMs: 40,
    });
    expect(res.roundTraces).toHaveLength(1);
    expect(res.roundTraces[0]?.deadlineExceeded).toBe(true);
    expect(res.mode).toBe("trio");
  });
});
