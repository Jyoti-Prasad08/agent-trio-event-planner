import {
  MAX_BUDGET_INR,
  MAX_GUEST_COUNT,
  MIN_BUDGET_INR,
  MIN_GUEST_COUNT,
} from "../../lib/core/rulesCatalog";
import { formatInr } from "../../lib/export/format";
import { FormField } from "./FormField";
import type { FormErrors } from "./types";

export interface CoreInputsState {
  eventType: string;
  setEventType: (value: string) => void;
  eventDate: string;
  setEventDate: (value: string) => void;
  budgetText: string;
  setBudgetText: (value: string) => void;
  guestCountText: string;
  setGuestCountText: (value: string) => void;
  errors: FormErrors;
  clearFieldError: (field: keyof FormErrors) => void;
  refs: {
    eventType: React.RefObject<HTMLInputElement | null>;
    eventDate: React.RefObject<HTMLInputElement | null>;
    budget: React.RefObject<HTMLInputElement | null>;
    guestCount: React.RefObject<HTMLInputElement | null>;
  };
}

function NumericInputsPair({ s }: Readonly<{ s: CoreInputsState }>): React.JSX.Element {
  const numericBudget = Number(s.budgetText);
  const budgetHint =
    Number.isFinite(numericBudget) && numericBudget > 0
      ? `Cap: ${formatInr(Math.round(numericBudget))}`
      : undefined;
  return (
    <>
      <FormField
        id="field-budget"
        name="budget"
        label="Budget (INR)"
        type="number"
        min={MIN_BUDGET_INR}
        max={MAX_BUDGET_INR}
        step={1}
        value={s.budgetText}
        inputRef={s.refs.budget}
        error={s.errors.budget}
        hint={budgetHint}
        onChange={(v) => {
          s.setBudgetText(v);
          s.clearFieldError("budget");
        }}
      />
      <FormField
        id="field-guestCount"
        name="guestCount"
        label="Guest Count"
        type="number"
        min={MIN_GUEST_COUNT}
        max={MAX_GUEST_COUNT}
        step={1}
        value={s.guestCountText}
        inputRef={s.refs.guestCount}
        error={s.errors.guestCount}
        onChange={(v) => {
          s.setGuestCountText(v);
          s.clearFieldError("guestCount");
        }}
      />
    </>
  );
}

export function CoreInputsGrid({ s }: Readonly<{ s: CoreInputsState }>): React.JSX.Element {
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-4">
      <FormField
        id="field-eventType"
        name="eventType"
        label="Event Type"
        type="text"
        value={s.eventType}
        inputRef={s.refs.eventType}
        error={s.errors.eventType}
        placeholder="e.g., College Fest, AI Workshop"
        onChange={(v) => {
          s.setEventType(v);
          s.clearFieldError("eventType");
        }}
      />
      <FormField
        id="field-eventDate"
        name="eventDate"
        label="Event Date"
        type="date"
        value={s.eventDate}
        inputRef={s.refs.eventDate}
        error={s.errors.eventDate}
        onChange={(v) => {
          s.setEventDate(v);
          s.clearFieldError("eventDate");
        }}
      />
      <NumericInputsPair s={s} />
    </div>
  );
}
