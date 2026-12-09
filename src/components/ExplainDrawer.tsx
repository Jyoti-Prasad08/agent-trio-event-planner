"use client";

import { useEffect } from "react";
import { Info, X } from "lucide-react";
import { type ItemExplanation, explainPlanItem } from "../lib/core/explain";
import type { PlanResult } from "../lib/core/schemas";
import { ExplainRuleList } from "./ExplainRuleList";

export interface ExplainDrawerProps {
  selectedItemId: string | null;
  result: PlanResult | null;
  onClose: () => void;
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
}

function safeExplain(
  selectedItemId: string | null,
  result: PlanResult | null
): ItemExplanation | null {
  if (!selectedItemId || !result) {
    return null;
  }
  try {
    return explainPlanItem(
      selectedItemId,
      result.input,
      result.plan,
      result.violations,
      result.today
    );
  } catch {
    return null;
  }
}

function useEscapeDrawerClose(enabled: boolean, onClose: () => void): void {
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return (): void => {
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [enabled, onClose]);
}

function DrawerHeader({
  headingRef,
  hasExplanation,
  onClose,
}: Readonly<{
  headingRef?: React.RefObject<HTMLHeadingElement | null> | undefined;
  hasExplanation: boolean;
  onClose: () => void;
}>): React.JSX.Element {
  return (
    <div className="flex items-start justify-between gap-2 border-b border-slate-300 pb-2.5">
      <div>
        <h3 ref={headingRef} tabIndex={-1} className="m-0 text-base font-bold">
          Rule Provenance
        </h3>
        <p className="mt-0.5 mb-0 text-xs text-slate-600">
          Deterministic checks &amp; adversarial audit for selected item
        </p>
      </div>
      {hasExplanation ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close explanation panel"
          className="inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center gap-1 rounded-md border border-slate-500 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-100"
        >
          <X size={16} aria-hidden="true" />
          <span>Close</span>
        </button>
      ) : null}
    </div>
  );
}

/**
 * Accessible inline rule-provenance panel displaying satisfied rules,
 * violated rules, and suggested fixes for the selected Schedule, Budget, or Checklist item.
 */
export function ExplainDrawer({
  selectedItemId,
  result,
  onClose,
  headingRef,
}: Readonly<ExplainDrawerProps>): React.JSX.Element {
  const explanation = safeExplain(selectedItemId, result);
  useEscapeDrawerClose(explanation !== null, onClose);

  return (
    <aside
      className="explain-drawer sticky top-4 flex flex-col gap-3.5 rounded-[10px] border border-slate-300 bg-white p-5 shadow-xs"
      aria-label="Rule explanation"
      aria-live="polite"
    >
      <DrawerHeader
        headingRef={headingRef}
        hasExplanation={explanation !== null}
        onClose={onClose}
      />
      {explanation ? (
        <ExplainRuleList explanation={explanation} />
      ) : (
        <div className="flex items-start gap-2 text-sm text-slate-600">
          <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p className="m-0">
            Select any Schedule block, Budget allocation, or Checklist task (click or press
            Enter/Space) to inspect which verifier rules passed or failed.
          </p>
        </div>
      )}
    </aside>
  );
}
