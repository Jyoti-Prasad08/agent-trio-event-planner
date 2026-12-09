"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle,
} from "lucide-react";
import { explainPlanItem, type ItemExplanation } from "../lib/core/explain";
import type { PlanResult } from "../lib/core/schemas";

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

/**
 * Accessible inline rule-provenance panel displaying satisfied rules,
 * violated rules, and suggested fixes for the selected Schedule, Budget, or Checklist item.
 */
export function ExplainDrawer({
  selectedItemId,
  result,
  onClose,
  headingRef,
}: ExplainDrawerProps): React.JSX.Element {
  const explanation = safeExplain(selectedItemId, result);

  return (
    <aside
      className="card explain-drawer"
      aria-label="Rule explanation"
      aria-live="polite"
    >
      <div className="explain-header">
        <div>
          <h3
            ref={headingRef}
            tabIndex={-1}
            className="explain-heading"
          >
            Rule Provenance
          </h3>
          <p className="explain-subtitle">
            Deterministic checks &amp; adversarial audit for selected item
          </p>
        </div>
        {explanation ? (
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            aria-label="Close explanation panel"
          >
            <X size={16} aria-hidden="true" />
            <span>Close</span>
          </button>
        ) : null}
      </div>

      {!explanation ? (
        <div className="explain-empty">
          <Info size={18} aria-hidden="true" />
          <p>
            Select any Schedule block, Budget allocation, or Checklist task (click
            or press Enter/Space) to inspect which verifier rules passed or failed.
          </p>
        </div>
      ) : (
        <div className="explain-body">
          <div className="explain-item-meta">
            <span className="badge badge-info">
              <span>{explanation.itemType.toUpperCase()}</span>
            </span>
            <code className="code-pill">{explanation.itemId}</code>
          </div>
          <h4 className="explain-item-title">{explanation.title}</h4>

          <section aria-label="Violated rules" className="explain-section">
            <h5 className="explain-section-title">
              Violated Rules ({explanation.violatedRules.length})
            </h5>
            {explanation.violatedRules.length === 0 ? (
              <p className="explain-none">
                <CheckCircle2 size={15} aria-hidden="true" />
                <span>No rule violations on this item.</span>
              </p>
            ) : (
              <ul className="explain-rule-list">
                {explanation.violatedRules.map((violation, index) => (
                  <li
                    key={`${violation.rule}-${index}`}
                    className="explain-rule-card explain-rule-violated"
                  >
                    <div className="explain-rule-top">
                      <span
                        className={
                          violation.severity === "blocking"
                            ? "badge badge-danger"
                            : "badge badge-warning"
                        }
                      >
                        {violation.severity === "blocking" ? (
                          <XCircle size={13} aria-hidden="true" />
                        ) : (
                          <AlertTriangle size={13} aria-hidden="true" />
                        )}
                        <span>{violation.severity}</span>
                      </span>
                      <code className="code-pill">{violation.rule}</code>
                      <span className="explain-source">
                        Source: {violation.source}
                      </span>
                    </div>
                    <p className="explain-rule-msg">{violation.message}</p>
                    {violation.suggestedFix ? (
                      <p className="explain-rule-fix">
                        <strong>Suggested fix:</strong> {violation.suggestedFix}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-label="Satisfied rules" className="explain-section">
            <h5 className="explain-section-title">
              Satisfied Rules ({explanation.satisfiedRules.length})
            </h5>
            {explanation.satisfiedRules.length === 0 ? (
              <p className="explain-none-muted">
                No item-specific satisfied checks recorded.
              </p>
            ) : (
              <ul className="explain-rule-list">
                {explanation.satisfiedRules.map((satisfied) => (
                  <li
                    key={satisfied.rule}
                    className="explain-rule-card explain-rule-satisfied"
                  >
                    <div className="explain-rule-top">
                      <span className="badge badge-success">
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>Passed</span>
                      </span>
                      <code className="code-pill">{satisfied.rule}</code>
                    </div>
                    <p className="explain-rule-msg">{satisfied.reason}</p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </aside>
  );
}
