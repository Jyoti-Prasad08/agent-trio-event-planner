import { describe, expect, it } from "vitest";
import { type PlanStreamEvent, runAgentTrio } from "../../src/lib/agents/orchestrator";
import type { EventInput, TaskGraph } from "../../src/lib/core/schemas";
import type { GenerateStructuredParams, LlmCallResult, LlmClient } from "../../src/lib/llm/types";

const TODAY = "2026-12-09";

const SAMPLE_INPUT: EventInput = {
  eventType: "Outdoor Tech Workshop",
  eventDate: "2026-12-20",
  budget: 30000,
  guestCount: 120,
  venueType: "outdoor",
  notes: "Prefer vegetarian snacks and hands-on lab tables.",
};

const VALID_TASK_GRAPH: TaskGraph = {
  steps: [
    {
      id: "s1",
      title: "Allocate INR 30,000 budget",
      assignedTo: "workhorse",
      deliverable: "budget",
      dependsOn: [],
      priority: "critical",
      constraints: ["Stay under INR 30,000 cap with >=10% contingency."],
    },
    {
      id: "s2",
      title: "Build outdoor workshop schedule",
      assignedTo: "workhorse",
      deliverable: "schedule",
      dependsOn: [],
      priority: "high",
      constraints: ["Include pre-event setup block and zero overlaps."],
    },
    {
      id: "s3",
      title: "Safety, permits & weather checklist",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["s1", "s2"],
      priority: "critical",
      constraints: ["Include crowd marshals, permits, rain canopy, first-aid."],
    },
    {
      id: "s4",
      title: "AV & registration readiness checklist",
      assignedTo: "workhorse",
      deliverable: "checklist",
      dependsOn: ["s3"],
      priority: "normal",
      constraints: ["Include AV soundcheck, power backup, and Wi-Fi."],
    },
    {
      id: "s5",
      title: "Adversarial plan audit",
      assignedTo: "devils_advocate",
      deliverable: "audit",
      dependsOn: ["s1", "s2", "s3", "s4"],
      priority: "critical",
      constraints: ["Audit budget realism, schedule buffers, and safety gaps."],
    },
  ],
};

function extractStepIdFromPrompt(prompt: string): string | undefined {
  const match = prompt.match(/"stepId":\s*"([^"]+)"/);
  return match?.[1];
}

function isMastermindCall(params: GenerateStructuredParams<unknown>): boolean {
  return params.systemInstruction?.includes("You are Mastermind") ?? false;
}

function isWorkhorseCall(params: GenerateStructuredParams<unknown>): boolean {
  return params.systemInstruction?.includes("You are Workhorse") ?? false;
}

function isDevilsAdvocateCall(params: GenerateStructuredParams<unknown>): boolean {
  return params.systemInstruction?.includes("You are the Devil's Advocate") ?? false;
}

function okResult<T>(data: T): LlmCallResult<T> {
  return {
    ok: true,
    data,
    modelUsed: "mock-gemini",
    attempts: 1,
    latencyMs: 5,
  };
}

describe("runAgentTrio orchestrator", () => {
  it("drops hallucinated DA findings via firewall, re-runs only targeted failing steps, and converges", async () => {
    const workhorseCallsByStep: Record<string, number> = {
      s1: 0,
      s2: 0,
      s3: 0,
      s4: 0,
    };
    let daCallCount = 0;

    const client: LlmClient = {
      async generateStructured<T>(
        params: GenerateStructuredParams<T>
      ): Promise<LlmCallResult<T>> {
        if (isMastermindCall(params)) {
          return okResult(VALID_TASK_GRAPH as T);
        }

        if (isWorkhorseCall(params)) {
          const stepId = extractStepIdFromPrompt(params.prompt) ?? "unknown";
          workhorseCallsByStep[stepId] = (workhorseCallsByStep[stepId] ?? 0) + 1;
          const callNum = workhorseCallsByStep[stepId];

          if (stepId === "s1") {
            // Draft 1: over budget (35,000 > 30,000); Rework (call 2): valid under 30,000 with >=10% contingency
            const budget =
              callNum === 1
                ? [
                    {
                      id: "bud-1",
                      category: "Venue & Canopies",
                      allocated: 20000,
                      rationale: "Outdoor hall and tent rental.",
                    },
                    {
                      id: "bud-2",
                      category: "Vegetarian Refreshments",
                      allocated: 12000,
                      rationale: "Snacks and hydration for 120 guests.",
                    },
                    {
                      id: "bud-3",
                      category: "Contingency Reserve",
                      allocated: 3000,
                      rationale: "10% reserve buffer.",
                    },
                  ]
                : [
                    {
                      id: "bud-1",
                      category: "Venue & Canopies",
                      allocated: 15000,
                      rationale: "Outdoor hall and tent rental.",
                    },
                    {
                      id: "bud-2",
                      category: "Vegetarian Refreshments",
                      allocated: 11500,
                      rationale: "Snacks and hydration for 120 guests.",
                    },
                    {
                      id: "bud-3",
                      category: "Contingency Reserve",
                      allocated: 3500,
                      rationale: "Reserve above 10%.",
                    },
                  ];
            return okResult({
              stepResults: [
                {
                  stepId: "s1",
                  budget,
                  ...(callNum > 1
                    ? {
                        resolutions: [
                          {
                            violationId: "viol-budget_over_cap-1",
                            change: "Reduced Venue and Refreshments so total is INR 30,000.",
                          },
                        ],
                      }
                    : {}),
                },
              ],
            } as T);
          }

          if (stepId === "s2") {
            // Draft 1: overlapping sch-1 and sch-2;
            // Call 2 (Round 2): fixes overlap, leaves sch-3 short lunch;
            // Call 3 (Round 3): expands lunch block per DA blocking finding
            const schedule =
              callNum === 1
                ? [
                    {
                      id: "sch-1",
                      startTime: "08:00",
                      endTime: "09:00",
                      title: "Venue Setup & AV Check",
                      owner: "Ops Lead",
                      location: "Main Tent",
                      category: "setup",
                      note: "Setup before guest arrival.",
                    },
                    {
                      id: "sch-2",
                      startTime: "08:45",
                      endTime: "11:00",
                      title: "Hands-On Workshop Lab",
                      owner: "Lead Mentor",
                      location: "Main Tent",
                      category: "session",
                      note: "Overlaps setup.",
                    },
                    {
                      id: "sch-3",
                      startTime: "11:10",
                      endTime: "11:25",
                      title: "Vegetarian Lunch Service",
                      owner: "Catering Lead",
                      location: "Dining Canopy",
                      category: "meal",
                      note: "Short meal slot.",
                    },
                  ]
                : callNum === 2
                  ? [
                      {
                        id: "sch-1",
                        startTime: "08:00",
                        endTime: "09:00",
                        title: "Venue Setup & AV Check",
                        owner: "Ops Lead",
                        location: "Main Tent",
                        category: "setup",
                        note: "Setup before guest arrival.",
                      },
                      {
                        id: "sch-2",
                        startTime: "09:10",
                        endTime: "11:00",
                        title: "Hands-On Workshop Lab",
                        owner: "Lead Mentor",
                        location: "Main Tent",
                        category: "session",
                        note: "Shifted to remove overlap.",
                      },
                      {
                        id: "sch-3",
                        startTime: "11:10",
                        endTime: "11:25",
                        title: "Vegetarian Lunch Service",
                        owner: "Catering Lead",
                        location: "Dining Canopy",
                        category: "meal",
                        note: "15-min meal slot.",
                      },
                    ]
                  : [
                      {
                        id: "sch-1",
                        startTime: "08:00",
                        endTime: "09:00",
                        title: "Venue Setup & AV Check",
                        owner: "Ops Lead",
                        location: "Main Tent",
                        category: "setup",
                        note: "Setup before guest arrival.",
                      },
                      {
                        id: "sch-2",
                        startTime: "09:10",
                        endTime: "11:00",
                        title: "Hands-On Workshop Lab",
                        owner: "Lead Mentor",
                        location: "Main Tent",
                        category: "session",
                        note: "Workshop lab session.",
                      },
                      {
                        id: "sch-3",
                        startTime: "11:10",
                        endTime: "11:55",
                        title: "Vegetarian Lunch Service",
                        owner: "Catering Lead",
                        location: "Dining Canopy",
                        category: "meal",
                        note: "Expanded to 45 minutes for 120 guests.",
                      },
                    ];
            return okResult({
              stepResults: [{ stepId: "s2", schedule }],
            } as T);
          }

          if (stepId === "s3") {
            // Draft 1: missing safety items (no crowd marshals, permit, rain backup, first-aid)
            // Rework (call 2): includes all required safety tasks
            const checklist =
              callNum === 1
                ? [
                    {
                      id: "chk-1",
                      phase: "pre-event",
                      task: "Confirm workshop syllabus and handouts",
                      owner: "Program Lead",
                      dueOffsetDays: -4,
                      leadTimeDays: 2,
                      dependsOn: [],
                      note: "Finalize lab materials.",
                    },
                  ]
                : [
                    {
                      id: "chk-1",
                      phase: "pre-event",
                      task: "Confirm workshop syllabus and handouts",
                      owner: "Program Lead",
                      dueOffsetDays: -4,
                      leadTimeDays: 2,
                      dependsOn: [],
                      note: "Finalize lab materials.",
                    },
                    {
                      id: "chk-2",
                      phase: "pre-event",
                      task: "Secure venue permit and fire safety NOC",
                      owner: "Compliance Lead",
                      dueOffsetDays: -5,
                      leadTimeDays: 3,
                      dependsOn: [],
                      note: "Required for 120 guests.",
                    },
                    {
                      id: "chk-3",
                      phase: "day-before",
                      task: "Install waterproof rain canopy and brief crowd marshals",
                      owner: "Safety Lead",
                      dueOffsetDays: -1,
                      leadTimeDays: 1,
                      dependsOn: ["chk-2"],
                      note: "Weather backup and egress stewards for outdoor site.",
                    },
                    {
                      id: "chk-4",
                      phase: "event-day",
                      task: "Stage first-aid kit and emergency contacts at entry",
                      owner: "Medical Lead",
                      dueOffsetDays: 0,
                      leadTimeDays: 0,
                      dependsOn: [],
                      note: "First-aid desk ready before doors open.",
                    },
                  ];
            return okResult({
              stepResults: [{ stepId: "s3", checklist }],
            } as T);
          }

          // stepId === "s4" — clean from Round 1, must NOT be re-called during targeted rework
          return okResult({
            stepResults: [
              {
                stepId: "s4",
                checklist: [
                  {
                    id: "chk-5",
                    phase: "day-before",
                    task: "Verify AV mics, power backup generator, and Wi-Fi",
                    owner: "AV Lead",
                    dueOffsetDays: -1,
                    leadTimeDays: 1,
                    dependsOn: [],
                    note: "Full AV and power readiness test.",
                  },
                ],
              },
            ],
          } as T);
        }

        if (isDevilsAdvocateCall(params)) {
          daCallCount += 1;

          if (daCallCount === 1) {
            // Round 1: 2 valid findings + 2 hallucinated-ID findings
            return okResult({
              verdict: "reject",
              findings: [
                {
                  id: "f1",
                  severity: "warning",
                  category: "budget",
                  targetStepId: "s1",
                  itemIds: ["bud-2"],
                  issue: "Refreshment allocation is tight for 120 guests.",
                  evidence: "bud-2 allocated 12000 for 120 guests.",
                  suggestedFix: "Confirm snack-only vegetarian portions fit INR 100/guest.",
                },
                {
                  id: "f2",
                  severity: "blocking",
                  category: "schedule",
                  targetStepId: "s2",
                  itemIds: ["sch-3"],
                  issue: "15 minutes is too short to serve lunch to 120 guests.",
                  evidence: "sch-3 'Vegetarian Lunch Service' runs 11:10 to 11:25.",
                  suggestedFix: "Extend sch-3 to at least 45 minutes.",
                },
                {
                  id: "f3-bad-step",
                  severity: "blocking",
                  category: "logistics",
                  targetStepId: "s999-nonexistent",
                  itemIds: ["sch-1"],
                  issue: "Hallucinated target step id.",
                  evidence: "sch-1 setup.",
                  suggestedFix: "Ignore.",
                },
                {
                  id: "f4-bad-item",
                  severity: "blocking",
                  category: "budget",
                  targetStepId: "s1",
                  itemIds: ["bud-999-missing"],
                  issue: "Hallucinated item id.",
                  evidence: "bud-999.",
                  suggestedFix: "Ignore.",
                },
              ],
            } as T);
          }

          if (daCallCount === 2) {
            // Round 2: deterministic checks pass, DA still flags sch-3 15-min lunch as blocking
            return okResult({
              verdict: "reject",
              findings: [
                {
                  id: "f5",
                  severity: "blocking",
                  category: "schedule",
                  targetStepId: "s2",
                  itemIds: ["sch-3"],
                  issue: "15-minute lunch window remains too brief for 120 guests.",
                  evidence: "sch-3 'Vegetarian Lunch Service' is 11:10-11:25.",
                  suggestedFix: "Extend sch-3 to 11:10-11:55.",
                },
              ],
            } as T);
          }

          // Round 3: clean approval
          return okResult({
            verdict: "approve",
            findings: [],
          } as T);
        }

        throw new Error("Unexpected LLM call");
      },
    };

    const events: PlanStreamEvent[] = [];
    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client,
      onEvent: (ev) => events.push(ev),
    });

    expect(result.mode).toBe("trio");
    expect(result.converged).toBe(true);
    expect(result.unresolved).toEqual([]);
    expect(result.roundTraces).toHaveLength(3);

    // Round 1 firewall dropped exactly 2 hallucinated findings out of 4
    expect(result.roundTraces[0]?.llmFindingCount).toBe(4);
    expect(result.roundTraces[0]?.firewallDroppedCount).toBe(2);
    expect(result.roundTraces[0]?.reworkedStepIds).toEqual([]);

    // Round 2 reworked s1, s2, s3 only (s4 was NEVER re-called)
    expect(workhorseCallsByStep.s4).toBe(1);
    expect(workhorseCallsByStep.s1).toBe(2);
    expect(workhorseCallsByStep.s3).toBe(2);
    // Round 3 reworked ONLY s2
    expect(workhorseCallsByStep.s2).toBe(3);

    expect(result.roundTraces[1]?.reworkedStepIds.sort()).toEqual(["s1", "s2", "s3"]);
    expect(result.roundTraces[2]?.reworkedStepIds).toEqual(["s2"]);
    expect(result.roundTraces[2]?.blockingCount).toBe(0);

    // Stream events emitted accurately
    const roundEvents = events.filter((e) => e.type === "round");
    const violationEvents = events.filter((e) => e.type === "violation");
    expect(roundEvents).toHaveLength(3);
    expect(violationEvents).toHaveLength(3);
    if (violationEvents[0]?.type === "violation") {
      expect(violationEvents[0].firewallDroppedCount).toBe(2);
    }
  });

  it("returns converged=false with unresolved blocking violations after 3 rounds when LLM is stubborn", async () => {
    const client: LlmClient = {
      async generateStructured<T>(
        params: GenerateStructuredParams<T>
      ): Promise<LlmCallResult<T>> {
        if (isMastermindCall(params)) {
          return okResult(VALID_TASK_GRAPH as T);
        }

        if (isWorkhorseCall(params)) {
          const stepId = extractStepIdFromPrompt(params.prompt) ?? "s1";
          if (stepId === "s1") {
            // Stubbornly stays over budget (45,000 > 30,000) every round
            return okResult({
              stepResults: [
                {
                  stepId: "s1",
                  budget: [
                    {
                      id: "bud-1",
                      category: "Venue",
                      allocated: 40000,
                      rationale: "Expensive venue.",
                    },
                    {
                      id: "bud-2",
                      category: "Contingency Reserve",
                      allocated: 5000,
                      rationale: "Reserve.",
                    },
                  ],
                },
              ],
            } as T);
          }

          if (stepId === "s2") {
            return okResult({
              stepResults: [
                {
                  stepId: "s2",
                  schedule: [
                    {
                      id: "sch-1",
                      startTime: "08:00",
                      endTime: "09:00",
                      title: "Setup & AV Check",
                      owner: "Ops Lead",
                      location: "Grounds",
                      category: "setup",
                      note: "Setup.",
                    },
                    {
                      id: "sch-2",
                      startTime: "09:10",
                      endTime: "11:00",
                      title: "Workshop Session",
                      owner: "Mentor",
                      location: "Grounds",
                      category: "session",
                      note: "Session.",
                    },
                  ],
                },
              ],
            } as T);
          }

          return okResult({
            stepResults: [
              {
                stepId,
                checklist: [
                  {
                    id: stepId === "s3" ? "chk-1" : "chk-2",
                    phase: "day-before",
                    task:
                      stepId === "s3"
                        ? "Confirm crowd marshals, venue permit, rain canopy, and first-aid kit"
                        : "Verify AV microphones, power backup, and Wi-Fi",
                    owner: "Safety Lead",
                    dueOffsetDays: -1,
                    leadTimeDays: 1,
                    dependsOn: [],
                    note: "Safety and AV ready.",
                  },
                ],
              },
            ],
          } as T);
        }

        if (isDevilsAdvocateCall(params)) {
          return okResult({
            verdict: "approve",
            findings: [],
          } as T);
        }

        throw new Error("Unexpected LLM call");
      },
    };

    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client,
    });

    expect(result.mode).toBe("trio");
    expect(result.converged).toBe(false);
    expect(result.roundTraces).toHaveLength(3);
    expect(result.unresolved.length).toBeGreaterThan(0);
    expect(result.unresolved.some((v) => v.rule === "BUDGET_OVER_CAP")).toBe(true);
  });

  it("falls back cleanly to Track A on simulateOutage=true with 0 blocking violations", async () => {
    let llmCalls = 0;
    const client: LlmClient = {
      async generateStructured<T>(): Promise<LlmCallResult<T>> {
        llmCalls += 1;
        throw new Error("Should not invoke LLM during simulated outage");
      },
    };

    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client,
      simulateOutage: true,
    });

    expect(llmCalls).toBe(0);
    expect(result.mode).toBe("fallback_track_a");
    expect(result.converged).toBe(true);
    expect(result.unresolved).toEqual([]);
    expect(result.violations.filter((v) => v.severity === "blocking")).toHaveLength(0);
    expect(result.roundTraces).toHaveLength(1);
    expect(result.roundTraces[0]?.fallbackUsed).toBe(true);
    expect(result.roundTraces[0]?.fallbackReason).toBe("simulated_outage");
  });

  it("falls back cleanly to Track A on mocked 503 LLM outage", async () => {
    const client: LlmClient = {
      async generateStructured<T>(): Promise<LlmCallResult<T>> {
        return {
          ok: false,
          reason: "unavailable_503",
          message: "503 Service Unavailable",
          attempts: 3,
          latencyMs: 50,
        };
      },
    };

    const result = await runAgentTrio({
      input: SAMPLE_INPUT,
      today: TODAY,
      client,
    });

    expect(result.mode).toBe("fallback_track_a");
    expect(result.converged).toBe(true);
    expect(result.unresolved).toEqual([]);
    expect(result.violations.filter((v) => v.severity === "blocking")).toHaveLength(0);
    expect(result.roundTraces.some((t) => t.fallbackUsed)).toBe(true);
    expect(result.roundTraces[0]?.fallbackReason).toBe("unavailable_503");
  });
});
