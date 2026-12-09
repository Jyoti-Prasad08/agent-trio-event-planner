import { useCallback, useEffect, useRef } from "react";
import type { PlanStreamEvent, PlanStreamStage } from "../lib/agents/orchestrator";
import { type PlanResult, PlanResultSchema, type RoundTrace } from "../lib/core/schemas";
import type { EventFormSubmitPayload } from "./form/types";
import { extractApiErrorMessage, readNdjsonStream } from "./plannerHelpers";
import type { LiveRoundSummary } from "./WarRoom";

const LAST_PLAN_STORAGE_KEY = "agent-trio:last-plan:v1";

function persistLastPlan(result: PlanResult): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(LAST_PLAN_STORAGE_KEY, JSON.stringify(result));
    }
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

export function loadPersistedPlan(): PlanResult | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.localStorage.getItem(LAST_PLAN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = PlanResultSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export interface EventHandlers {
  setActiveStage: (s: PlanStreamStage | null) => void;
  setStatusMessage: (m: string) => void;
  setRoundTraces: React.Dispatch<React.SetStateAction<RoundTrace[]>>;
  setLiveRoundSummary: (s: LiveRoundSummary | null) => void;
  setResult: (r: PlanResult | null) => void;
  setSelectedItemId: (id: string | null) => void;
  setCheckedChecklistIds: (s: Set<string>) => void;
  setErrorMessage: (m: string | null) => void;
  markResultsFocus: () => void;
}

function applyPlanEvent(event: PlanStreamEvent, handlers: EventHandlers): void {
  if (event.type === "stage") {
    handlers.setActiveStage(event.stage);
    handlers.setStatusMessage(event.message);
  } else if (event.type === "round") {
    handlers.setRoundTraces((prev) => [
      ...prev.filter((t) => t.round !== event.trace.round),
      event.trace,
    ]);
    handlers.setStatusMessage(
      `Round ${String(event.trace.round)} completed: ${String(event.trace.blockingCount)} blocking, ${String(event.trace.warningCount)} warning(s).`
    );
  } else if (event.type === "violation") {
    handlers.setLiveRoundSummary({
      round: event.round,
      blockingCount: event.blockingCount,
      warningCount: event.warningCount,
      firewallDroppedCount: event.firewallDroppedCount,
    });
  } else if (event.type === "final") {
    persistLastPlan(event.result);
    handlers.markResultsFocus();
    handlers.setResult(event.result);
    handlers.setRoundTraces(event.result.roundTraces);
    handlers.setSelectedItemId(event.result.plan.schedule[0]?.id ?? null);
    handlers.setCheckedChecklistIds(new Set());
    handlers.setStatusMessage(
      event.result.converged
        ? `Plan verified and converged in ${String(event.result.roundTraces.length)} round(s).`
        : `Plan completed with ${String(event.result.unresolved.length)} unresolved blocking violation(s).`
    );
  } else {
    handlers.setErrorMessage(event.error);
    handlers.setStatusMessage(`Error: ${event.error}`);
  }
}

export async function streamPlanResponse(
  payload: EventFormSubmitPayload,
  signal: AbortSignal,
  handlers: EventHandlers
): Promise<void> {
  const response = await fetch("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!response.ok) {
    const errPayload: unknown = await response.json().catch(() => null);
    const msg = extractApiErrorMessage(errPayload, response.status);
    handlers.setErrorMessage(msg);
    handlers.setStatusMessage(`Request failed: ${msg}`);
    return;
  }
  await readNdjsonStream(response, (ev) => {
    applyPlanEvent(ev, handlers);
  });
}

function applyFocusTarget(params: {
  target: "results" | "explain" | "restore";
  resultsHeading: HTMLHeadingElement | null;
  explainHeading: HTMLHeadingElement | null;
  lastTrigger: HTMLElement | null;
}): void {
  const { target, resultsHeading, explainHeading, lastTrigger } = params;
  if (target === "results") {
    resultsHeading?.focus();
    return;
  }
  if (target === "explain") {
    explainHeading?.focus();
    return;
  }
  if (lastTrigger?.isConnected) {
    lastTrigger.focus();
  } else {
    resultsHeading?.focus();
  }
}

export function useFocusManagement(result: PlanResult | null, selectedItemId: string | null) {
  const resultsHeadingRef = useRef<HTMLHeadingElement | null>(null);
  const explainHeadingRef = useRef<HTMLHeadingElement>(null);
  const lastExplainTriggerRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<"results" | "explain" | "restore" | null>(null);

  const attachResultsHeadingRef = useCallback((el: HTMLHeadingElement | null): void => {
    resultsHeadingRef.current = el;
    if (el !== null && pendingFocusRef.current === "results") {
      pendingFocusRef.current = null;
      el.focus();
    }
  }, []);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    pendingFocusRef.current = null;
    applyFocusTarget({
      target,
      resultsHeading: resultsHeadingRef.current,
      explainHeading: explainHeadingRef.current,
      lastTrigger: lastExplainTriggerRef.current,
    });
  }, [result, selectedItemId]);

  return {
    resultsHeadingRef: attachResultsHeadingRef,
    explainHeadingRef,
    markResultsFocus: (): void => {
      pendingFocusRef.current = "results";
    },
    markExplainFocus: (el: Element | null): void => {
      if (el instanceof HTMLElement) lastExplainTriggerRef.current = el;
      pendingFocusRef.current = "explain";
    },
    markRestoreFocus: (): void => {
      pendingFocusRef.current = "restore";
    },
  };
}

export function resolveStreamError(err: unknown): string {
  return err instanceof Error && err.message.trim().length > 0
    ? err.message
    : "Network error while streaming plan.";
}
