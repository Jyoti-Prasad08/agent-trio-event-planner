import { useMemo } from "react";
import { CONTINGENCY_REGEX } from "../../lib/core/rulesCatalog";
import type { BudgetItem } from "../../lib/core/schemas";
import { formatInr } from "../../lib/export/format";

function BudgetUtilizationMeter({
  utilizationPct,
  totalAllocated,
  budgetCap,
  remaining,
}: Readonly<{
  utilizationPct: number;
  totalAllocated: number;
  budgetCap: number;
  remaining: number;
}>): React.JSX.Element {
  const safeMax = Math.max(1, budgetCap);
  const safeValue = Math.max(0, totalAllocated);
  return (
    <div className="mb-4">
      <div className="mb-1.5 flex justify-between text-[0.825rem] font-semibold">
        <span>Cap Utilization ({utilizationPct}%)</span>
        <span>Remaining: {formatInr(Math.max(0, remaining))}</span>
      </div>
      <meter
        aria-label="Budget allocation progress"
        min={0}
        max={safeMax}
        value={safeValue}
        className="budget-meter"
      >
        {utilizationPct}%
      </meter>
    </div>
  );
}

export function BudgetSummaryHeader({
  budgetCap,
  guestCount,
  items,
}: Readonly<{
  budgetCap: number;
  guestCount: number;
  items: BudgetItem[];
}>): React.JSX.Element {
  const s = useMemo(() => {
    const totalAllocated = items.reduce((sum, b) => sum + b.allocated, 0);
    const contingencyTotal = items
      .filter((b) => CONTINGENCY_REGEX.test(b.category) || CONTINGENCY_REGEX.test(b.id))
      .reduce((sum, b) => sum + b.allocated, 0);
    const perGuest = guestCount > 0 ? budgetCap / guestCount : 0;
    const utilizationPct =
      budgetCap > 0 ? Math.min(100, Math.round((totalAllocated / budgetCap) * 100)) : 0;
    const contingencyPct =
      budgetCap > 0 ? ((contingencyTotal / budgetCap) * 100).toFixed(1) : "0.0";
    return {
      totalAllocated,
      remaining: budgetCap - totalAllocated,
      contingencyTotal,
      contingencyPct,
      perGuest,
      utilizationPct,
    };
  }, [budgetCap, guestCount, items]);

  const metrics = [
    { label: "Total Cap", value: formatInr(budgetCap) },
    { label: "Total Allocated", value: formatInr(s.totalAllocated) },
    {
      label: "Contingency Reserve",
      value: `${formatInr(s.contingencyTotal)} (${s.contingencyPct}%)`,
    },
    { label: "Per-Guest Cost", value: formatInr(s.perGuest, 2) },
  ];

  return (
    <>
      <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="flex flex-col gap-0.5 rounded-lg border border-slate-300 bg-slate-50 p-3"
          >
            <span className="text-xs font-semibold text-slate-600">{m.label}</span>
            <strong className="text-base text-slate-900 tabular-nums">{m.value}</strong>
          </div>
        ))}
      </div>
      <BudgetUtilizationMeter
        utilizationPct={s.utilizationPct}
        totalAllocated={s.totalAllocated}
        budgetCap={budgetCap}
        remaining={s.remaining}
      />
    </>
  );
}
