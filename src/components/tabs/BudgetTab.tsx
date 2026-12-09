import { AlertTriangle, ShieldAlert } from "lucide-react";
import { CONTINGENCY_REGEX } from "../../lib/core/rulesCatalog";
import type { BudgetItem, Violation } from "../../lib/core/schemas";
import { formatInr } from "../../lib/export/format";
import { BudgetSummaryHeader } from "./BudgetSummary";
import { handleInspectKeyDown } from "./tabTypes";

export interface BudgetTabProps {
  isActive: boolean;
  budgetCap: number;
  guestCount: number;
  items: BudgetItem[];
  selectedItemId: string | null;
  violationsByItemId: ReadonlyMap<string, Violation[]>;
  onSelectItem: (itemId: string) => void;
}

function BudgetRowBadges({
  isContingency,
  issueCount,
}: Readonly<{ isContingency: boolean; issueCount: number }>): React.JSX.Element | null {
  if (!isContingency && issueCount === 0) return null;
  return (
    <>
      {isContingency ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-xs font-bold text-emerald-800">
          <ShieldAlert size={13} aria-hidden="true" />
          <span>Contingency Reserve</span>
        </span>
      ) : null}
      {issueCount > 0 ? (
        <span className="inline-flex items-center gap-1 rounded-full border border-red-300 bg-red-100 px-2 py-0.5 text-xs font-bold text-red-800">
          <AlertTriangle size={13} aria-hidden="true" />
          <span>{issueCount} issue(s)</span>
        </span>
      ) : null}
    </>
  );
}

function BudgetLineRow({
  item,
  budgetCap,
  isSelected,
  itemViolations,
  onSelectItem,
}: Readonly<{
  item: BudgetItem;
  budgetCap: number;
  isSelected: boolean;
  itemViolations: Violation[];
  onSelectItem: (itemId: string) => void;
}>): React.JSX.Element {
  const isContingency = CONTINGENCY_REGEX.test(item.category) || CONTINGENCY_REGEX.test(item.id);
  const sharePct = budgetCap > 0 ? ((item.allocated / budgetCap) * 100).toFixed(1) : "0.0";
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          onSelectItem(item.id);
        }}
        onKeyDown={(e) => {
          handleInspectKeyDown(e, item.id, onSelectItem);
        }}
        aria-pressed={isSelected}
        className={`flex min-h-[44px] w-full cursor-pointer flex-col gap-1.5 rounded-lg border px-4 py-3 text-left text-slate-900 transition-colors ${
          isContingency ? "border-l-4 border-l-emerald-800" : ""
        } ${
          isSelected
            ? "border-blue-700 bg-blue-50 ring-2 ring-blue-700"
            : "border-slate-300 bg-white hover:border-blue-700 hover:bg-blue-50"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <strong>{item.category}</strong>
            <BudgetRowBadges isContingency={isContingency} issueCount={itemViolations.length} />
          </div>
          <div className="flex items-baseline gap-1.5 tabular-nums">
            <strong>{formatInr(item.allocated)}</strong>
            <span className="text-xs text-slate-600">({sharePct}%)</span>
          </div>
        </div>
        <meter
          min={0}
          max={Math.max(1, budgetCap)}
          value={Math.max(0, item.allocated)}
          aria-label={`${item.category} share (${sharePct}%)`}
          className="budget-meter h-2"
        >
          {sharePct}%
        </meter>
        <p className="m-0 text-[0.85rem] text-slate-600">{item.rationale}</p>
      </button>
    </li>
  );
}

/**
 * Budget tab panel displaying INR cap utilization, contingency reserve, and line items.
 */
export function BudgetTab({
  isActive,
  budgetCap,
  guestCount,
  items,
  selectedItemId,
  violationsByItemId,
  onSelectItem,
}: Readonly<BudgetTabProps>): React.JSX.Element {
  return (
    <div
      role="tabpanel"
      id="panel-budget"
      aria-labelledby="tab-budget"
      hidden={!isActive}
      className="tab-panel p-5"
    >
      <h3 className="m-0 mb-3 text-base font-bold text-slate-900">Budget Breakdown (INR)</h3>
      <BudgetSummaryHeader budgetCap={budgetCap} guestCount={guestCount} items={items} />
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
        {items.map((item) => (
          <BudgetLineRow
            key={item.id}
            item={item}
            budgetCap={budgetCap}
            isSelected={selectedItemId === item.id}
            itemViolations={violationsByItemId.get(item.id) ?? []}
            onSelectItem={onSelectItem}
          />
        ))}
      </ul>
    </div>
  );
}
