import { describe, expect, it } from "vitest";
import { validateChecklistDag, validateTaskGraphDag } from "../../src/lib/core/dag";
import type { ChecklistItem, TaskGraph } from "../../src/lib/core/schemas";

function makeValidTaskGraph(): TaskGraph {
  return {
    steps: [
      {
        id: "step-budget",
        title: "Allocate Budget",
        assignedTo: "workhorse",
        deliverable: "budget",
        dependsOn: [],
        priority: "critical",
        constraints: ["Keep sum within cap"],
      },
      {
        id: "step-schedule",
        title: "Build Run-of-Show",
        assignedTo: "workhorse",
        deliverable: "schedule",
        dependsOn: [],
        priority: "high",
        constraints: ["Include pre-event setup"],
      },
      {
        id: "step-checklist",
        title: "Build Ops Checklist",
        assignedTo: "workhorse",
        deliverable: "checklist",
        dependsOn: ["step-budget", "step-schedule"],
        priority: "high",
        constraints: ["Cover safety and permits"],
      },
      {
        id: "step-audit",
        title: "Devil's Advocate Audit",
        assignedTo: "devils_advocate",
        deliverable: "audit",
        dependsOn: ["step-budget", "step-schedule", "step-checklist"],
        priority: "critical",
        constraints: ["Challenge feasibility"],
      },
    ],
  };
}

describe("validateTaskGraphDag", () => {
  it("validates a multi-layer parallel DAG and returns execution layers", () => {
    const graph = makeValidTaskGraph();
    const result = validateTaskGraphDag(graph);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.layers).toHaveLength(3);
    expect(result.layers[0]?.map((s) => s.id)).toEqual(["step-budget", "step-schedule"]);
    expect(result.layers[1]?.map((s) => s.id)).toEqual(["step-checklist"]);
    expect(result.layers[2]?.map((s) => s.id)).toEqual(["step-audit"]);
  });

  it("detects cycles in task dependencies", () => {
    const graph = makeValidTaskGraph();
    const s0 = graph.steps[0];
    if (!s0) throw new Error("Missing step 0");
    graph.steps[0] = {
      ...s0,
      dependsOn: ["step-checklist"],
    };

    const result = validateTaskGraphDag(graph);
    expect(result.valid).toBe(false);
    expect(result.layers).toEqual([]);
    expect(result.errors.some((e) => /cycle/i.test(e))).toBe(true);
  });

  it("detects self-dependency cycle", () => {
    const graph = makeValidTaskGraph();
    const s1 = graph.steps[1];
    if (!s1) throw new Error("Missing step 1");
    graph.steps[1] = {
      ...s1,
      dependsOn: ["step-schedule"],
    };

    const result = validateTaskGraphDag(graph);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => /cycle/i.test(e))).toBe(true);
  });

  it("detects dangling dependsOn references", () => {
    const graph = makeValidTaskGraph();
    const s2 = graph.steps[2];
    if (!s2) throw new Error("Missing step 2");
    graph.steps[2] = {
      ...s2,
      dependsOn: ["step-nonexistent"],
    };

    const result = validateTaskGraphDag(graph);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => /dangling/i.test(e) && e.includes("step-nonexistent"))).toBe(
      true
    );
  });

  it("detects duplicate step IDs", () => {
    const graph = makeValidTaskGraph();
    const s0 = graph.steps[0];
    if (!s0) throw new Error("Missing step 0");
    graph.steps.push({
      ...s0,
      title: "Duplicate Budget Step",
    });

    const result = validateTaskGraphDag(graph);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => /duplicate/i.test(e))).toBe(true);
  });

  it("detects missing required deliverables or wrong audit count", () => {
    const missingChecklist: TaskGraph = {
      steps: makeValidTaskGraph().steps.filter((s) => s.deliverable !== "checklist"),
    };
    const resMissing = validateTaskGraphDag(missingChecklist);
    expect(resMissing.valid).toBe(false);
    expect(resMissing.errors.some((e) => e.includes('"checklist"'))).toBe(true);

    const twoAudits = makeValidTaskGraph();
    twoAudits.steps.push({
      id: "step-audit-2",
      title: "Second Audit",
      assignedTo: "devils_advocate",
      deliverable: "audit",
      dependsOn: ["step-audit"],
      priority: "normal",
      constraints: ["Second pass"],
    });
    const resTwoAudits = validateTaskGraphDag(twoAudits);
    expect(resTwoAudits.valid).toBe(false);
    expect(resTwoAudits.errors.some((e) => /exactly one devils_advocate/i.test(e))).toBe(true);

    const zeroAudits: TaskGraph = {
      steps: makeValidTaskGraph().steps.filter((s) => s.assignedTo !== "devils_advocate"),
    };
    const resZeroAudits = validateTaskGraphDag(zeroAudits);
    expect(resZeroAudits.valid).toBe(false);
    expect(resZeroAudits.errors.some((e) => /exactly one devils_advocate/i.test(e))).toBe(true);
  });
});

describe("validateChecklistDag", () => {
  const baseItem = (id: string, dependsOn: string[] = []): ChecklistItem => ({
    id,
    phase: "pre-event",
    task: `Task ${id}`,
    owner: "Ops Lead",
    dueOffsetDays: -3,
    leadTimeDays: 1,
    dependsOn,
    note: "",
  });

  it("accepts a valid checklist DAG", () => {
    const items = [
      baseItem("chk-1", []),
      baseItem("chk-2", ["chk-1"]),
      baseItem("chk-3", ["chk-1", "chk-2"]),
    ];
    const result = validateChecklistDag(items);
    expect(result.valid).toBe(true);
    expect(result.cycleItemIds).toEqual([]);
    expect(result.missingRefErrors).toEqual([]);
  });

  it("detects checklist cycles and leaves acyclic tasks out of cycleItemIds", () => {
    const items = [
      baseItem("chk-ok", []),
      baseItem("chk-a", ["chk-b"]),
      baseItem("chk-b", ["chk-a"]),
    ];
    const result = validateChecklistDag(items);
    expect(result.valid).toBe(false);
    expect(result.cycleItemIds).toEqual(["chk-a", "chk-b"]);
    expect(result.missingRefErrors).toEqual([]);
  });

  it("detects missing checklist dependsOn IDs", () => {
    const items = [baseItem("chk-1", ["chk-ghost"])];
    const result = validateChecklistDag(items);
    expect(result.valid).toBe(false);
    expect(result.cycleItemIds).toEqual([]);
    expect(result.missingRefErrors).toEqual([{ itemId: "chk-1", missingId: "chk-ghost" }]);
  });
});
