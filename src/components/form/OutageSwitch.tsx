"use client";

import { ShieldAlert } from "lucide-react";

export interface OutageSwitchProps {
  switchId: string;
  labelId: string;
  checked: boolean;
  onToggle: () => void;
}

/**
 * Accessible toggle switch for simulating API outage and exercising Track A fallback.
 */
export function OutageSwitch({
  switchId,
  labelId,
  checked,
  onToggle,
}: Readonly<OutageSwitchProps>): React.JSX.Element {
  return (
    <div className="flex items-start gap-3">
      <button
        id={switchId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={labelId}
        onClick={onToggle}
        className="inline-flex min-h-[44px] min-w-[48px] shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-0"
      >
        <span
          aria-hidden="true"
          className={`relative block h-7 w-12 rounded-full border-2 p-0.5 transition-colors ${
            checked ? "border-blue-700 bg-blue-700" : "border-slate-500 bg-slate-500"
          }`}
        >
          <span
            className={`block h-5 w-5 rounded-full bg-white transition-transform ${
              checked ? "translate-x-5" : "translate-x-0"
            }`}
          />
        </span>
        <span className="sr-only">{checked ? "Enabled" : "Disabled"}</span>
      </button>
      <div className="flex flex-col gap-0.5">
        <label
          id={labelId}
          htmlFor={switchId}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-semibold text-slate-900"
        >
          <ShieldAlert size={15} aria-hidden="true" />
          <span>Simulate API Outage (Test Track A Fallback)</span>
        </label>
        <span className="text-[0.8125rem] text-slate-600">
          {checked
            ? "Enabled: bypasses Gemini API and runs deterministic Track A planner."
            : "Disabled: runs live Agent Trio with automatic fallback on failure."}
        </span>
      </div>
    </div>
  );
}
