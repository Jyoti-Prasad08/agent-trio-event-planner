import { describe, expect, it } from "vitest";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import type { EventInput, PlanResult } from "../../src/lib/core/schemas";
import { verifyPlan } from "../../src/lib/core/verifier";
import {
  escapeIcsText,
  escapeMarkdownCell,
  exportToICS,
  exportToMarkdown,
} from "../../src/lib/export/exportPlan";
import {
  formatDisplayDate,
  formatInr,
  formatTime12h,
} from "../../src/lib/export/format";

const TODAY = "2026-12-09";

function buildTestPlanResult(): PlanResult {
  const input: EventInput = {
    eventType: "AI Workshop",
    eventDate: "2026-12-23",
    budget: 45000,
    guestCount: 60,
    venueType: "indoor",
    notes: "Projector & vegetarian snacks",
  };
  const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
  const violations = verifyPlan(input, plan, taskGraph, TODAY);
  return {
    input,
    archetype: "workshop",
    today: TODAY,
    mode: "fallback_track_a",
    taskGraph,
    plan,
    violations,
    unresolved: violations.filter((v) => v.severity === "blocking"),
    roundTraces: [
      {
        round: 1,
        startedAt: "2026-12-09T08:00:00.000Z",
        durationMs: 12,
        deterministicViolationCount: 0,
        llmFindingCount: 0,
        firewallDroppedCount: 0,
        blockingCount: 0,
        warningCount: 0,
        rejectedStepIds: [],
        reworkedStepIds: [],
        fallbackUsed: true,
        fallbackReason: "Simulated outage",
      },
    ],
    converged: true,
    totalDurationMs: 12,
  };
}

describe("format utilities", () => {
  it("formats INR values in en-IN grouping", () => {
    expect(formatInr(150000)).toContain("1,50,000");
    expect(formatInr(45000)).toContain("45,000");
    expect(formatInr(750.5, 2)).toContain("750.50");
  });

  it("converts 24-hour HH:MM strings to 12-hour format", () => {
    expect(formatTime12h("00:05")).toBe("12:05 AM");
    expect(formatTime12h("09:00")).toBe("9:00 AM");
    expect(formatTime12h("12:00")).toBe("12:00 PM");
    expect(formatTime12h("16:45")).toBe("4:45 PM");
    expect(formatTime12h("invalid")).toBe("invalid");
  });

  it("formats YYYY-MM-DD dates deterministically without timezone shift", () => {
    const formatted = formatDisplayDate("2026-12-23");
    expect(formatted).toContain("23");
    expect(formatted).toContain("2026");
    expect(formatDisplayDate("bad-date")).toBe("bad-date");
  });
});

describe("exportToICS (RFC 5545 + CRLF injection defense)", () => {
  it("neutralizes injected CRLF BEGIN:VEVENT payloads and preserves exact VEVENT count", () => {
    const base = buildTestPlanResult();
    const expectedCount = base.plan.schedule.length;
    expect(expectedCount).toBeGreaterThan(0);

    const injectedPayload =
      "Keynote\r\nBEGIN:VEVENT\r\nSUMMARY:Forged Event\r\nEND:VEVENT\r\nTrailing;Comma,Slash\\End";

    const poisoned: PlanResult = {
      ...base,
      input: {
        ...base.input,
        eventType: "Summit\r\nBEGIN:VEVENT\r\nSUMMARY:InjectedHeader",
      },
      plan: {
        ...base.plan,
        schedule: base.plan.schedule.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                title: injectedPayload,
                owner: "Ops\nATTENDEE:mailto:evil@example.com",
                location: "Hall A; Room 2, Floor 1",
                note: "Line 1\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:evil",
              }
            : item
        ),
      },
    };

    const ics = exportToICS(poisoned);

    const beginMatches = ics.match(/^BEGIN:VEVENT$/gm) ?? [];
    const endMatches = ics.match(/^END:VEVENT$/gm) ?? [];
    expect(beginMatches.length).toBe(expectedCount);
    expect(endMatches.length).toBe(expectedCount);

    expect(ics).toContain("BEGIN:VCALENDAR\r\n");
    expect(ics).toContain("END:VCALENDAR\r\n");

    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).not.toMatch(/^SUMMARY:Forged Event/m);
    expect(unfolded).not.toMatch(/^ATTENDEE:/m);
    expect(unfolded).not.toMatch(/^UID:evil/m);

    const escaped = escapeIcsText("A;B,C\\D\r\nBEGIN:VEVENT");
    expect(escaped).toBe("A\\;B\\,C\\\\D\\nBEGIN:VEVENT");
    expect(escaped).not.toContain("\r");
    expect(escaped).not.toContain("\n");
  });
});

describe("exportToMarkdown (table and markup injection defense)", () => {
  it("escapes pipes, newlines, backticks, and HTML brackets in exported tables", () => {
    const base = buildTestPlanResult();
    const firstSchedule = base.plan.schedule[0];
    const firstBudget = base.plan.budget[0];
    const firstChecklist = base.plan.checklist[0];
    expect(firstSchedule).toBeDefined();
    expect(firstBudget).toBeDefined();
    expect(firstChecklist).toBeDefined();

    const poisoned: PlanResult = {
      ...base,
      input: {
        ...base.input,
        notes: "```js\nalert(1)\n```\n<script>bad()</script>",
      },
      plan: {
        ...base.plan,
        schedule: base.plan.schedule.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                title: "Session | Injected\n| --- | --- |",
                note: "Use `code` and <img src=x>",
              }
            : item
        ),
        budget: base.plan.budget.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                rationale: "Cost | split\r\n| fake | row |",
              }
            : item
        ),
        checklist: base.plan.checklist.map((item, idx) =>
          idx === 0
            ? {
                ...item,
                task: "Check `mic` | speaker\nnext line",
              }
            : item
        ),
      },
    };

    const md = exportToMarkdown(poisoned);

    expect(md).toContain("Session \\| Injected \\| --- \\| --- \\|");
    expect(md).toContain("Use \\`code\\` and &lt;img src=x&gt;");
    expect(md).toContain("Cost \\| split \\| fake \\| row \\|");
    expect(md).toContain("Check \\`mic\\` \\| speaker next line");
    expect(md).not.toContain("```js");
    expect(md).not.toContain("<script>");

    const escaped = escapeMarkdownCell("a|b\nc`d<e>");
    expect(escaped).toBe("a\\|b c\\`d&lt;e&gt;");
    expect(escapeMarkdownCell("=CMD('calc')")).toBe("\\=CMD('calc')");
    expect(escapeMarkdownCell("[click](javascript:alert(1))")).toBe(
      "\\[click\\](javascript:alert(1))"
    );
  });
});
