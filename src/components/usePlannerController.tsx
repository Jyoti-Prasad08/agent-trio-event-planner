import { useEffect, useRef, useState } from "react";
import type { PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";
import type { EventFormSubmitPayload } from "./form/types";
import {
  type EventHandlers,
  loadPersistedPlan,
  resolveStreamError,
  streamPlanResponse,
  useFocusManagement,
} from "./usePlannerStream";
import type { LiveRoundSummary } from "./WarRoom";

function useControllerState() {
  const [isStreaming, setIsStreaming] = useState(false);
  const [activeStage, setActiveStage] = useState<PlanStreamStage | null>(null);
  const [statusMessage, setStatusMessage] = useState(
    "Ready. Configure your event constraints and generate a verified plan."
  );
  const [roundTraces, setRoundTraces] = useState<RoundTrace[]>([]);
  const [liveRoundSummary, setLiveRoundSummary] = useState<LiveRoundSummary | null>(null);
  const [result, setResult] = useState<PlanResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [checkedChecklistIds, setCheckedChecklistIds] = useState<Set<string>>(() => new Set());
  return {
    isStreaming,
    setIsStreaming,
    activeStage,
    setActiveStage,
    statusMessage,
    setStatusMessage,
    roundTraces,
    setRoundTraces,
    liveRoundSummary,
    setLiveRoundSummary,
    result,
    setResult,
    errorMessage,
    setErrorMessage,
    selectedItemId,
    setSelectedItemId,
    checkedChecklistIds,
    setCheckedChecklistIds,
  };
}

function resetForStreamStart(s: ReturnType<typeof useControllerState>): void {
  s.setIsStreaming(true);
  s.setActiveStage("mastermind");
  s.setErrorMessage(null);
  s.setResult(null);
  s.setRoundTraces([]);
  s.setLiveRoundSummary(null);
  s.setSelectedItemId(null);
  s.setStatusMessage("Submitting event constraints to Agent Trio...");
}

const DEFAULT_CLIENT_TIMEOUT_MS = 100_000;

function isTimeoutAbort(err: unknown, signal: AbortSignal): boolean {
  if (err instanceof DOMException && err.name === "TimeoutError") return true;
  return signal.reason instanceof DOMException && signal.reason.name === "TimeoutError";
}

function handleStreamLifecycleError(
  err: unknown,
  signal: AbortSignal,
  s: ReturnType<typeof useControllerState>
): void {
  const timedOut = isTimeoutAbort(err, signal);
  if (!timedOut && err instanceof DOMException && err.name === "AbortError") return;
  const msg = timedOut
    ? "Planning request timed out after 100s. Please retry or enable Track A fallback."
    : resolveStreamError(err);
  s.setErrorMessage(msg);
  s.setStatusMessage(`Error: ${msg}`);
}

async function runStreamLifecycle(params: {
  payload: EventFormSubmitPayload;
  abortRef: React.RefObject<AbortController | null>;
  s: ReturnType<typeof useControllerState>;
  handlers: EventHandlers;
  timeoutMs: number;
}): Promise<void> {
  const { payload, abortRef, s, handlers, timeoutMs } = params;
  abortRef.current?.abort();
  const controller = new AbortController();
  abortRef.current = controller;
  resetForStreamStart(s);
  const timeoutId = setTimeout(() => {
    controller.abort(new DOMException("Planning request timed out after 100s.", "TimeoutError"));
  }, timeoutMs);
  try {
    await streamPlanResponse(payload, controller.signal, handlers);
  } catch (err) {
    handleStreamLifecycleError(err, controller.signal, s);
  } finally {
    clearTimeout(timeoutId);
    if (abortRef.current === controller) {
      abortRef.current = null;
      s.setIsStreaming(false);
      s.setActiveStage(null);
    }
  }
}

function buildHandlers(
  s: ReturnType<typeof useControllerState>,
  markResultsFocus: () => void
): EventHandlers {
  return {
    setActiveStage: s.setActiveStage,
    setStatusMessage: s.setStatusMessage,
    setRoundTraces: s.setRoundTraces,
    setLiveRoundSummary: s.setLiveRoundSummary,
    setResult: s.setResult,
    setSelectedItemId: s.setSelectedItemId,
    setCheckedChecklistIds: s.setCheckedChecklistIds,
    setErrorMessage: s.setErrorMessage,
    markResultsFocus,
  };
}

function toggleCheckedId(
  setChecked: React.Dispatch<React.SetStateAction<Set<string>>>,
  id: string
): void {
  setChecked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
}

export function usePlannerController(timeoutMs: number = DEFAULT_CLIENT_TIMEOUT_MS) {
  const s = useControllerState();
  const { setResult, setRoundTraces, setSelectedItemId, setStatusMessage } = s;
  const abortRef = useRef<AbortController | null>(null);
  const focus = useFocusManagement(s.result, s.selectedItemId);
  useEffect(() => {
    const saved = loadPersistedPlan();
    if (saved) {
      setResult(saved);
      setRoundTraces(saved.roundTraces);
      setSelectedItemId(saved.plan.schedule[0]?.id ?? null);
      setStatusMessage("Restored last verified plan from local storage.");
    }
    return (): void => {
      abortRef.current?.abort();
    };
  }, [setResult, setRoundTraces, setSelectedItemId, setStatusMessage]);
  const handlers = buildHandlers(s, focus.markResultsFocus);
  return {
    isStreaming: s.isStreaming,
    activeStage: s.activeStage,
    statusMessage: s.statusMessage,
    roundTraces: s.roundTraces,
    liveRoundSummary: s.liveRoundSummary,
    result: s.result,
    errorMessage: s.errorMessage,
    selectedItemId: s.selectedItemId,
    checkedChecklistIds: s.checkedChecklistIds,
    resultsHeadingRef: focus.resultsHeadingRef,
    explainHeadingRef: focus.explainHeadingRef,
    handleSubmit: (payload: EventFormSubmitPayload): Promise<void> =>
      runStreamLifecycle({ payload, abortRef, s, handlers, timeoutMs }),
    handleCancel: (): void => {
      abortRef.current?.abort();
      abortRef.current = null;
      s.setIsStreaming(false);
      s.setActiveStage(null);
      s.setStatusMessage("Planning run cancelled by user.");
    },
    toggleChecklist: (id: string): void => {
      toggleCheckedId(s.setCheckedChecklistIds, id);
    },
    selectItem: (id: string): void => {
      focus.markExplainFocus(document.activeElement);
      s.setSelectedItemId(id);
    },
    closeExplain: (): void => {
      focus.markRestoreFocus();
      s.setSelectedItemId(null);
    },
  };
}
