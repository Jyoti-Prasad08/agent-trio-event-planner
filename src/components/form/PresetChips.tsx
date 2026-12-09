"use client";

import { Sparkles } from "lucide-react";
import { EVENT_PRESETS, type PresetSpec } from "./types";

export interface PresetChipsProps {
  labelId: string;
  currentEventType: string;
  onSelectPreset: (preset: PresetSpec) => void;
}

/**
 * Accessible quick-preset chip buttons for pre-filling common event archetypes.
 */
export function PresetChips({
  labelId,
  currentEventType,
  onSelectPreset,
}: Readonly<PresetChipsProps>): React.JSX.Element {
  return (
    <div className="mb-4">
      <span className="mb-2 block text-[0.8125rem] font-semibold text-slate-600" id={labelId}>
        Quick Presets
      </span>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={labelId}>
        {EVENT_PRESETS.map((preset) => {
          const isSelected =
            currentEventType.trim().toLowerCase() === preset.eventType.toLowerCase();
          return (
            <button
              key={preset.id}
              type="button"
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-2 text-sm font-semibold transition-colors ${
                isSelected
                  ? "border-blue-700 bg-blue-700 text-white"
                  : "border-slate-500 bg-slate-100 text-slate-900 hover:border-blue-700 hover:bg-blue-50"
              }`}
              aria-pressed={isSelected}
              onClick={() => {
                onSelectPreset(preset);
              }}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>{preset.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
