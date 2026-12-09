"use client";

import { useEffect, useRef, useState } from "react";
import { Calendar, Download, FileText, Printer } from "lucide-react";
import type { PlanStreamEvent, PlanStreamStage } from "../lib/agents/orchestrator";
import type { PlanResult, RoundTrace } from "../lib/core/schemas";
import {
  exportToICS,
  exportToMarkdown,
  triggerDownload,
} from "../lib/export/exportPlan";
import { formatDisplayDate, formatInr } from "../lib/export/format";
import { EventForm, type EventFormSubmitPayload } from "./EventForm";
import { ExplainDrawer } from "./ExplainDrawer";
import { PlanTabs } from "./PlanTabs";
import { type LiveRoundSummary, WarRoom } from "./WarRoom";

export interface PlannerAppProps {
  defaultToday: string;
}

function toSafeSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "event-plan";
}

function extractApiErrorMessage(payload: unknown, status: number): string {
  if (typeof payload === "object" && payload !== null) {
    const record = payload as Record<string, unknown>;
    const baseError =
      typeof record.error === "string"
        ? record.error
        : `Request failed with status ${status}.`;
    if (
      typeof record.fieldErrors === "object" &&
      record.fieldErrors !== null
    ) {
      const messages: string[] = [];
      for (const value of Object.values(
        record.fieldErrors as Record<string, unknown>
      )) {
        if (Array.isArray(value)) {
          for (const item of value) {
            if (typeof item === "string" && item.trim().length > 0) {
              messages.push(item);
            }
          }
        }
      }
      if (messages.length > 0) {
        return `${baseError} ${messages.join(" ")}`;
      }
    }
    return baseError;
  }
  return `Request failed with status ${status}.`;
}

/**
 * Client orchestrator shell managing NDJSON streaming to /api/plan,
 * abort-on-resubmit, focus management on completion, and export actions.
 */
export function PlannerApp({
  defaultToday,
}: PlannerAppProps): React.JSX.Element {
  const [isStreaming, setIsStreaming] = useState<boolean>(false);
  const [activeStage, setActiveStage] = useState<PlanStreamStage | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>(
    "Ready. Configure your event constraints and generate a verified plan."
  );
  const [roundTraces, setRoundTraces] = useState<RoundTrace[]>([]);
  const [liveRoundSummary, setLiveRoundSummary] =
    useState<LiveRoundSummary | null>(null);
  const [result, setResult] = useState<PlanResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [checkedChecklistIds, setCheckedChecklistIds] = useState<Set<string>>(
    () => new Set()
  );

  const abortControllerRef = useRef<AbortController | null>(null);
  const resultsHeadingRef = useRef<HTMLHeadingElement>(null);
  const explainHeadingRef = useRef<HTMLHeadingElement>(null);
  const lastExplainTriggerRef = useRef<HTMLElement | null>(null);
  const pendingFocusRef = useRef<"results" | "explain" | "restore" | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) {
      return;
    }
    if (target === "results" && resultsHeadingRef.current) {
      pendingFocusRef.current = null;
      resultsHeadingRef.current.focus();
    } else if (target === "explain" && explainHeadingRef.current) {
      pendingFocusRef.current = null;
      explainHeadingRef.current.focus();
    } else if (target === "restore") {
      pendingFocusRef.current = null;
      const trigger = lastExplainTriggerRef.current;
      if (trigger && trigger.isConnected) {
        trigger.focus();
      } else {
        resultsHeadingRef.current?.focus();
      }
    }
  }, [result, selectedItemId]);

  const handleAbort = (): void => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsStreaming(false);
    setActiveStage(null);
    setStatusMessage("Planning run cancelled by user.");
  };

  const applyStreamEvent = (event: PlanStreamEvent): void => {
    switch (event.type) {
      case "stage":
        setActiveStage(event.stage);
        setStatusMessage(event.message);
        break;
      case "round":
        setRoundTraces((prev) => {
          const withoutDup = prev.filter(
            (trace) => trace.round !== event.trace.round
          );
          return [...withoutDup, event.trace];
        });
        setStatusMessage(
          `Round ${event.trace.round} completed: ${event.trace.blockingCount} blocking, ${event.trace.warningCount} warning(s).`
        );
        break;
      case "violation":
        setLiveRoundSummary({
          round: event.round,
          blockingCount: event.blockingCount,
          warningCount: event.warningCount,
          firewallDroppedCount: event.firewallDroppedCount,
        });
        break;
      case "final":
        pendingFocusRef.current = "results";
        setResult(event.result);
        setRoundTraces(event.result.roundTraces);
        setSelectedItemId(event.result.plan.schedule[0]?.id ?? null);
        setCheckedChecklistIds(new Set());
        setStatusMessage(
          event.result.converged
            ? `Plan verified and converged in ${event.result.roundTraces.length} round(s).`
            : `Plan completed with ${event.result.unresolved.length} unresolved blocking violation(s).`
        );
        break;
      case "error":
        setErrorMessage(event.error);
        setStatusMessage(`Error: ${event.error}`);
        break;
    }
  };

  const handleSubmit = async (
    payload: EventFormSubmitPayload
  ): Promise<void> => {
    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsStreaming(true);
    setActiveStage("mastermind");
    setErrorMessage(null);
    setResult(null);
    setRoundTraces([]);
    setLiveRoundSummary(null);
    setSelectedItemId(null);
    setStatusMessage("Submitting event constraints to Agent Trio...");

    try {
      const response = await fetch("/api/plan", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorPayload: unknown = null;
        try {
          errorPayload = await response.json();
        } catch {
          errorPayload = null;
        }
        const message = extractApiErrorMessage(errorPayload, response.status);
        setErrorMessage(message);
        setStatusMessage(`Request failed: ${message}`);
        return;
      }

      if (!response.body) {
        const text = await response.text();
        for (const line of text.split("\n")) {
          const trimmed = line.trim();
          if (trimmed.length > 0) {
            const parsed = JSON.parse(trimmed) as PlanStreamEvent;
            applyStreamEvent(parsed);
          }
        }
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.length === 0) {
            continue;
          }
          const parsed = JSON.parse(trimmed) as PlanStreamEvent;
          applyStreamEvent(parsed);
        }
      }

      const tail = buffer.trim();
      if (tail.length > 0) {
        const parsed = JSON.parse(tail) as PlanStreamEvent;
        applyStreamEvent(parsed);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      const message =
        err instanceof Error && err.message.trim().length > 0
          ? err.message
          : "Network error while streaming plan.";
      setErrorMessage(message);
      setStatusMessage(`Error: ${message}`);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setIsStreaming(false);
        setActiveStage(null);
      }
    }
  };

  const handleSelectItem = (itemId: string): void => {
    const active = document.activeElement;
    if (active instanceof HTMLElement) {
      lastExplainTriggerRef.current = active;
    }
    pendingFocusRef.current = "explain";
    setSelectedItemId(itemId);
  };

  const handleCloseExplain = (): void => {
    pendingFocusRef.current = "restore";
    setSelectedItemId(null);
  };

  const handleToggleChecklistItem = (itemId: string): void => {
    setCheckedChecklistIds((prev) => {
      const next = new Set(prev);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  };

  const handleExportMarkdown = (): void => {
    if (!result) {
      return;
    }
    const markdown = exportToMarkdown(result);
    const filename = `${toSafeSlug(result.input.eventType)}-${result.input.eventDate}.md`;
    triggerDownload(markdown, filename, "text/markdown;charset=utf-8");
  };

  const handleExportIcs = (): void => {
    if (!result) {
      return;
    }
    const ics = exportToICS(result);
    const filename = `${toSafeSlug(result.input.eventType)}-${result.input.eventDate}.ics`;
    triggerDownload(ics, filename, "text/calendar;charset=utf-8");
  };

  const handlePrint = (): void => {
    window.print();
  };

  return (
    <div className="planner-shell">
      <EventForm
        defaultToday={defaultToday}
        isSubmitting={isStreaming}
        onSubmit={(payload) => {
          void handleSubmit(payload);
        }}
        onCancel={handleAbort}
      />

      <WarRoom
        isStreaming={isStreaming}
        activeStage={activeStage}
        statusMessage={statusMessage}
        roundTraces={roundTraces}
        liveRoundSummary={liveRoundSummary}
        result={result}
        errorMessage={errorMessage}
      />

      {result ? (
        <section
          aria-labelledby="results-heading"
          className="results-section"
        >
          <div className="card results-header-card">
            <div className="results-title-block">
              <h2
                id="results-heading"
                ref={resultsHeadingRef}
                tabIndex={-1}
                className="section-title results-heading"
              >
                Verified Plan: {result.input.eventType}
              </h2>
              <p className="results-meta">
                <span>
                  <Calendar size={14} aria-hidden="true" />{" "}
                  {formatDisplayDate(result.input.eventDate)}
                </span>
                <span>Venue: {result.input.venueType}</span>
                <span>Guests: {result.input.guestCount}</span>
                <span>Cap: {formatInr(result.input.budget)}</span>
              </p>
            </div>

            <div className="export-actions no-print">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleExportMarkdown}
              >
                <FileText size={16} aria-hidden="true" />
                <span>Export Markdown</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handleExportIcs}
              >
                <Download size={16} aria-hidden="true" />
                <span>Export .ics</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={handlePrint}
              >
                <Printer size={16} aria-hidden="true" />
                <span>Print</span>
              </button>
            </div>
          </div>

          <div className="results-workspace">
            <PlanTabs
              result={result}
              selectedItemId={selectedItemId}
              onSelectItem={handleSelectItem}
              checkedChecklistIds={checkedChecklistIds}
              onToggleChecklistItem={handleToggleChecklistItem}
            />
            <ExplainDrawer
              selectedItemId={selectedItemId}
              result={result}
              onClose={handleCloseExplain}
              headingRef={explainHeadingRef}
            />
          </div>
        </section>
      ) : null}
    </div>
  );
}
