"use client";

import { useMemo, useRef, useState } from "react";
import { CalendarClock, ClipboardCheck, FileSearch, FlaskConical, IndianRupee } from "lucide-react";
import { runWhatIfScenarios } from "../lib/core/scenarios";
import type { PlanResult, Violation } from "../lib/core/schemas";
import { AuditTrailTab } from "./tabs/AuditTrailTab";
import { BudgetTab } from "./tabs/BudgetTab";
import { ChecklistTab } from "./tabs/ChecklistTab";
import { ScenariosTab } from "./tabs/ScenariosTab";
import { ScheduleTab } from "./tabs/ScheduleTab";
import { type PlanTabId, buildViolationsByItemId } from "./tabs/tabTypes";

export interface PlanTabsProps {
  result: PlanResult;
  selectedItemId: string | null;
  onSelectItem: (itemId: string) => void;
  checkedChecklistIds: ReadonlySet<string>;
  onToggleChecklistItem: (itemId: string) => void;
}

interface TabSpec {
  id: PlanTabId;
  label: string;
  icon: React.JSX.Element;
}

const TABS: readonly TabSpec[] = [
  { id: "schedule", label: "Schedule", icon: <CalendarClock size={16} aria-hidden="true" /> },
  { id: "budget", label: "Budget", icon: <IndianRupee size={16} aria-hidden="true" /> },
  { id: "checklist", label: "Checklist", icon: <ClipboardCheck size={16} aria-hidden="true" /> },
  { id: "audit", label: "Audit Trail", icon: <FileSearch size={16} aria-hidden="true" /> },
  { id: "scenarios", label: "Scenarios", icon: <FlaskConical size={16} aria-hidden="true" /> },
];

function TabStrip({
  activeTab,
  tabRefs,
  onSelectTab,
  onTabListKeyDown,
}: Readonly<{
  activeTab: PlanTabId;
  tabRefs: React.RefObject<(HTMLButtonElement | null)[]>;
  onSelectTab: (id: PlanTabId) => void;
  onTabListKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}>): React.JSX.Element {
  return (
    <div
      role="tablist"
      aria-label="Event plan deliverables"
      tabIndex={-1}
      onKeyDown={onTabListKeyDown}
      className="no-print flex flex-wrap border-b border-slate-300 bg-slate-100"
    >
      {TABS.map((tab, index) => {
        const isSelected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={isSelected}
            aria-controls={`panel-${tab.id}`}
            tabIndex={isSelected ? 0 : -1}
            onClick={() => {
              onSelectTab(tab.id);
            }}
            className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 border-0 border-b-[3px] px-4 py-3 text-sm font-semibold transition-colors ${
              isSelected
                ? "border-b-blue-700 bg-white text-blue-700"
                : "border-b-transparent bg-transparent text-slate-600 hover:bg-slate-200 hover:text-slate-900"
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function PlanTabPanels({
  activeTab,
  result,
  selectedItemId,
  violationsByItemId,
  checkedChecklistIds,
  scenarios,
  onSelectItem,
  onToggleChecklistItem,
}: Readonly<{
  activeTab: PlanTabId;
  result: PlanResult;
  selectedItemId: string | null;
  violationsByItemId: ReadonlyMap<string, Violation[]>;
  checkedChecklistIds: ReadonlySet<string>;
  scenarios: ReturnType<typeof runWhatIfScenarios>;
  onSelectItem: (itemId: string) => void;
  onToggleChecklistItem: (itemId: string) => void;
}>): React.JSX.Element {
  return (
    <>
      <ScheduleTab
        isActive={activeTab === "schedule"}
        schedule={result.plan.schedule}
        selectedItemId={selectedItemId}
        violationsByItemId={violationsByItemId}
        onSelectItem={onSelectItem}
      />
      <BudgetTab
        isActive={activeTab === "budget"}
        budgetCap={result.input.budget}
        guestCount={result.input.guestCount}
        items={result.plan.budget}
        selectedItemId={selectedItemId}
        violationsByItemId={violationsByItemId}
        onSelectItem={onSelectItem}
      />
      <ChecklistTab
        isActive={activeTab === "checklist"}
        checklist={result.plan.checklist}
        selectedItemId={selectedItemId}
        checkedChecklistIds={checkedChecklistIds}
        violationsByItemId={violationsByItemId}
        onSelectItem={onSelectItem}
        onToggleChecklistItem={onToggleChecklistItem}
      />
      <AuditTrailTab isActive={activeTab === "audit"} result={result} />
      <ScenariosTab isActive={activeTab === "scenarios"} scenarios={scenarios} />
    </>
  );
}

/**
 * Accessible WAI-ARIA 5-tab shell coordinating Schedule, Budget, Checklist,
 * Audit Trail, and zero-LLM Scenarios panels.
 */
export function PlanTabs({
  result,
  selectedItemId,
  onSelectItem,
  checkedChecklistIds,
  onToggleChecklistItem,
}: Readonly<PlanTabsProps>): React.JSX.Element {
  const [activeTab, setActiveTab] = useState<PlanTabId>("schedule");
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const violationsByItemId = useMemo(
    () => buildViolationsByItemId(result.violations),
    [result.violations]
  );
  const scenarios = useMemo(
    () => runWhatIfScenarios(result.input, result.plan, result.taskGraph, result.today),
    [result.input, result.plan, result.taskGraph, result.today]
  );

  const handleTabListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const index = TABS.findIndex((t) => t.id === activeTab);
    const current = index >= 0 ? index : 0;
    const keyMap: Record<string, number> = {
      ArrowRight: (current + 1) % TABS.length,
      ArrowLeft: (current - 1 + TABS.length) % TABS.length,
      Home: 0,
      End: TABS.length - 1,
    };
    const nextIndex = keyMap[event.key];
    if (nextIndex === undefined) return;
    event.preventDefault();
    const targetTab = TABS[nextIndex];
    if (targetTab) {
      setActiveTab(targetTab.id);
      tabRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div className="print-card overflow-hidden rounded-[10px] border border-slate-300 bg-white shadow-xs">
      <TabStrip
        activeTab={activeTab}
        tabRefs={tabRefs}
        onSelectTab={setActiveTab}
        onTabListKeyDown={handleTabListKeyDown}
      />
      <PlanTabPanels
        activeTab={activeTab}
        result={result}
        selectedItemId={selectedItemId}
        violationsByItemId={violationsByItemId}
        checkedChecklistIds={checkedChecklistIds}
        scenarios={scenarios}
        onSelectItem={onSelectItem}
        onToggleChecklistItem={onToggleChecklistItem}
      />
    </div>
  );
}
