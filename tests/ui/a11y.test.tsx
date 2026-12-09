// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventForm } from "../../src/components/EventForm";
import { ExplainDrawer } from "../../src/components/ExplainDrawer";
import { PlannerApp } from "../../src/components/PlannerApp";
import { PlanTabs } from "../../src/components/PlanTabs";
import { WarRoom } from "../../src/components/WarRoom";
import { generateFallbackPlan } from "../../src/lib/core/fallbackPlanner";
import type { EventInput, PlanResult, RoundTrace } from "../../src/lib/core/schemas";
import { verifyPlan } from "../../src/lib/core/verifier";

declare module "vitest" {
  interface Assertion<R, T> {
    toHaveNoViolations(this: Assertion<R, T>): R;
  }
}

expect.extend(toHaveNoViolations);

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const TODAY = "2026-12-09";

function createSamplePlanResult(): PlanResult {
  const input: EventInput = {
    eventType: "College Fest",
    eventDate: "2026-12-23",
    budget: 180000,
    guestCount: 250,
    venueType: "outdoor",
    notes: "Stage, sound check, and emergency medical desk",
  };
  const { taskGraph, plan } = generateFallbackPlan(input, TODAY);
  const violations = verifyPlan(input, plan, taskGraph, TODAY);
  return {
    input,
    archetype: "fest",
    today: TODAY,
    mode: "trio",
    taskGraph,
    plan,
    violations,
    unresolved: violations.filter((v) => v.severity === "blocking"),
    roundTraces: [
      {
        round: 1,
        startedAt: "2026-12-09T08:00:00.000Z",
        durationMs: 420,
        deterministicViolationCount: 2,
        llmFindingCount: 1,
        firewallDroppedCount: 1,
        blockingCount: 2,
        warningCount: 0,
        rejectedStepIds: ["step-budget"],
        reworkedStepIds: ["step-budget"],
        fallbackUsed: false,
      },
      {
        round: 2,
        startedAt: "2026-12-09T08:00:01.000Z",
        durationMs: 310,
        deterministicViolationCount: 0,
        llmFindingCount: 0,
        firewallDroppedCount: 0,
        blockingCount: 0,
        warningCount: 0,
        rejectedStepIds: [],
        reworkedStepIds: [],
        fallbackUsed: false,
      },
    ],
    converged: true,
    totalDurationMs: 730,
  };
}

describe("EventForm accessibility and validation", () => {
  it("passes axe in idle state", async () => {
    const { container } = render(
      <EventForm defaultToday={TODAY} isSubmitting={false} onSubmit={vi.fn()} />
    );

    expect(await axe(container)).toHaveNoViolations();
    expect(screen.getByRole("switch")).toHaveAttribute("aria-checked", "false");
  });

  it("sets aria-invalid and aria-describedby linking to role=alert errors on invalid submit and passes axe", async () => {
    const onSubmit = vi.fn();
    const { container } = render(
      <EventForm defaultToday={TODAY} isSubmitting={false} onSubmit={onSubmit} />
    );

    const eventTypeInput = screen.getByLabelText(/Event Type/i);
    const budgetInput = screen.getByLabelText(/Budget \(INR\)/i);
    const guestInput = screen.getByLabelText(/Guest Count/i);
    const dateInput = screen.getByLabelText(/Event Date/i);

    fireEvent.change(eventTypeInput, { target: { value: "A" } });
    fireEvent.change(budgetInput, { target: { value: "500" } });
    fireEvent.change(guestInput, { target: { value: "2" } });
    fireEvent.change(dateInput, { target: { value: "2026-12-01" } });

    fireEvent.click(screen.getByRole("button", { name: /Generate Verified Plan/i }));

    expect(onSubmit).not.toHaveBeenCalled();

    expect(eventTypeInput).toHaveAttribute("aria-invalid", "true");
    expect(budgetInput).toHaveAttribute("aria-invalid", "true");
    expect(guestInput).toHaveAttribute("aria-invalid", "true");
    expect(dateInput).toHaveAttribute("aria-invalid", "true");

    const eventTypeDescribedBy = eventTypeInput.getAttribute("aria-describedby");
    expect(eventTypeDescribedBy).toBeTruthy();
    const alertEl = document.getElementById(eventTypeDescribedBy ?? "");
    expect(alertEl).not.toBeNull();
    expect(alertEl).toHaveAttribute("role", "alert");

    const errorSummary = screen.getByRole("alert", { name: /Please fix 4 validation errors/i });
    expect(document.activeElement).toBe(errorSummary);
    const jumpLink = within(errorSummary).getByRole("link", { name: /Event Type/i });
    expect(jumpLink).toHaveAttribute("href", "#field-eventType");
    fireEvent.click(jumpLink);
    expect(document.activeElement).toBe(eventTypeInput);

    expect(await axe(container)).toHaveNoViolations();
  });

  it("toggles Simulate API Outage switch and updates aria-checked", () => {
    const onSubmit = vi.fn();
    render(<EventForm defaultToday={TODAY} isSubmitting={false} onSubmit={onSubmit} />);

    const outageSwitch = screen.getByRole("switch");
    expect(outageSwitch).toHaveAttribute("aria-checked", "false");
    fireEvent.click(outageSwitch);
    expect(outageSwitch).toHaveAttribute("aria-checked", "true");

    fireEvent.click(screen.getByRole("button", { name: /Generate Verified Plan/i }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]?.[0]).toMatchObject({
      simulateOutage: true,
    });
  });
});

describe("WarRoom accessibility", () => {
  it("passes axe during streaming state", async () => {
    const traces: RoundTrace[] = [
      {
        round: 1,
        startedAt: "2026-12-09T08:00:00.000Z",
        durationMs: 250,
        deterministicViolationCount: 3,
        llmFindingCount: 2,
        firewallDroppedCount: 1,
        blockingCount: 3,
        warningCount: 1,
        rejectedStepIds: ["step-budget"],
        reworkedStepIds: ["step-budget"],
        fallbackUsed: false,
      },
    ];

    const { container } = render(
      <WarRoom
        isStreaming={true}
        activeStage="rework"
        statusMessage="Reworking budget allocation for round 2..."
        roundTraces={traces}
        liveRoundSummary={{
          round: 1,
          blockingCount: 3,
          warningCount: 1,
          firewallDroppedCount: 1,
        }}
        result={null}
        errorMessage={null}
      />
    );

    expect(screen.getByText(/Firewall dropped 1 hallucinated citation/i)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it("passes axe in converged state with Track A fallback banner", async () => {
    const result = createSamplePlanResult();
    const fallbackResult: PlanResult = {
      ...result,
      mode: "fallback_track_a",
      roundTraces: result.roundTraces.map((trace, idx) =>
        idx === 0
          ? {
              ...trace,
              fallbackUsed: true,
              fallbackReason: "Simulated API outage active.",
            }
          : trace
      ),
    };

    const { container } = render(
      <WarRoom
        isStreaming={false}
        activeStage={null}
        statusMessage="Plan verified via Track A fallback."
        roundTraces={fallbackResult.roundTraces}
        liveRoundSummary={null}
        result={fallbackResult}
        errorMessage={null}
      />
    );

    expect(screen.getByText(/Track A Fallback Active/i)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});

describe("PlanTabs & ExplainDrawer accessibility and keyboard navigation", () => {
  it("supports ArrowRight, ArrowLeft, Home, and End across all 5 tabs and passes axe on every tab", async () => {
    const result = createSamplePlanResult();
    const firstScheduleId = result.plan.schedule[0]?.id ?? null;

    const { container } = render(
      <div>
        <PlanTabs
          result={result}
          selectedItemId={firstScheduleId}
          onSelectItem={vi.fn()}
          checkedChecklistIds={new Set()}
          onToggleChecklistItem={vi.fn()}
        />
        <ExplainDrawer selectedItemId={firstScheduleId} result={result} onClose={vi.fn()} />
      </div>
    );

    const tablist = screen.getByRole("tablist");
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs).toHaveLength(5);

    const expectedOrder = ["Schedule", "Budget", "Checklist", "Audit Trail", "Scenarios"];

    // Check initial tab + axe
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    expect(await axe(container)).toHaveNoViolations();

    // Navigate forward through all 5 tabs via ArrowRight and run axe on each
    for (let i = 0; i < expectedOrder.length - 1; i += 1) {
      const currentTab = tabs[i];
      const nextTab = tabs[i + 1];
      if (!currentTab || !nextTab) {
        throw new Error("Missing expected tab element");
      }
      fireEvent.keyDown(currentTab, { key: "ArrowRight" });
      expect(nextTab).toHaveAttribute("aria-selected", "true");
      expect(nextTab).toHaveAttribute("tabindex", "0");
      expect(document.activeElement).toBe(nextTab);
      expect(await axe(container)).toHaveNoViolations();
    }

    // Wrap around from last tab to first via ArrowRight
    const lastTab = tabs[4];
    const firstTab = tabs[0];
    if (!lastTab || !firstTab) {
      throw new Error("Missing boundary tab elements");
    }
    fireEvent.keyDown(lastTab, { key: "ArrowRight" });
    expect(firstTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(firstTab);

    // Wrap backwards from first tab to last via ArrowLeft
    fireEvent.keyDown(firstTab, { key: "ArrowLeft" });
    expect(lastTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(lastTab);

    // Home jumps to first tab; End jumps to last tab
    fireEvent.keyDown(lastTab, { key: "Home" });
    expect(firstTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(firstTab);

    fireEvent.keyDown(firstTab, { key: "End" });
    expect(lastTab).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(lastTab);
  });

  it("opens ExplainDrawer on Enter or Space activation of a plan item", () => {
    const result = createSamplePlanResult();
    const firstSchedule = result.plan.schedule[0];
    const secondSchedule = result.plan.schedule[1];
    expect(firstSchedule).toBeDefined();
    expect(secondSchedule).toBeDefined();
    if (!firstSchedule || !secondSchedule) {
      return;
    }

    const onSelectItem = vi.fn();
    const { rerender } = render(
      <div>
        <PlanTabs
          result={result}
          selectedItemId={null}
          onSelectItem={onSelectItem}
          checkedChecklistIds={new Set()}
          onToggleChecklistItem={vi.fn()}
        />
        <ExplainDrawer selectedItemId={null} result={result} onClose={vi.fn()} />
      </div>
    );

    const firstButton = screen.getByRole("button", {
      name: new RegExp(firstSchedule.title, "i"),
    });
    fireEvent.keyDown(firstButton, { key: "Enter" });
    expect(onSelectItem).toHaveBeenCalledWith(firstSchedule.id);

    const secondButton = screen.getByRole("button", {
      name: new RegExp(secondSchedule.title, "i"),
    });
    fireEvent.keyDown(secondButton, { key: " " });
    expect(onSelectItem).toHaveBeenCalledWith(secondSchedule.id);

    rerender(
      <div>
        <PlanTabs
          result={result}
          selectedItemId={secondSchedule.id}
          onSelectItem={onSelectItem}
          checkedChecklistIds={new Set()}
          onToggleChecklistItem={vi.fn()}
        />
        <ExplainDrawer selectedItemId={secondSchedule.id} result={result} onClose={vi.fn()} />
      </div>
    );

    const aside = screen.getByRole("complementary", {
      name: /Rule explanation/i,
    });
    expect(within(aside).getByText(secondSchedule.id)).toBeInTheDocument();
    expect(within(aside).getByText(secondSchedule.title)).toBeInTheDocument();
  });

  it("moves focus to Results on plan completion and restores focus on Explain close", async () => {
    const sample = createSamplePlanResult();
    const ndjsonPayload = `${JSON.stringify({
      type: "final",
      result: sample,
      timestamp: "2026-12-09T08:00:00.000Z",
    })}\n`;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(ndjsonPayload, {
        status: 200,
        headers: { "Content-Type": "application/x-ndjson" },
      })
    );

    try {
      render(<PlannerApp defaultToday={TODAY} />);
      fireEvent.click(screen.getByRole("button", { name: /Generate Verified Plan/i }));

      const resultsHeading = await screen.findByRole("heading", {
        name: /Verified Plan:/i,
      });
      expect(document.activeElement).toBe(resultsHeading);

      const secondSchedule = sample.plan.schedule[1];
      expect(secondSchedule).toBeDefined();
      if (!secondSchedule) {
        return;
      }

      const scheduleButton = screen.getByRole("button", {
        name: new RegExp(secondSchedule.title, "i"),
      });
      scheduleButton.focus();
      fireEvent.click(scheduleButton);

      const explainHeading = screen.getByRole("heading", {
        name: /Rule Provenance/i,
      });
      expect(document.activeElement).toBe(explainHeading);

      const closeButton = screen.getByRole("button", {
        name: /Close explanation panel/i,
      });
      fireEvent.click(closeButton);
      expect(document.activeElement).toBe(scheduleButton);

      // Remounting with persisted plan in localStorage restores results WITHOUT stealing focus
      cleanup();
      render(<PlannerApp defaultToday={TODAY} />);
      expect(screen.getByRole("heading", { name: /Verified Plan:/i })).toBeInTheDocument();
      expect(document.activeElement).toBe(document.body);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
