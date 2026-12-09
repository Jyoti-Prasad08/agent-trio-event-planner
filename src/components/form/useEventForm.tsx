import { useRef, useState } from "react";
import type { VenueType } from "../../lib/core/schemas";
import {
  type EventFormSubmitPayload,
  type FormErrors,
  type PresetSpec,
  addDaysToIso,
  validateEventFormInput,
} from "./types";

function useEventFormRefs() {
  const eventType = useRef<HTMLInputElement>(null);
  const eventDate = useRef<HTMLInputElement>(null);
  const budget = useRef<HTMLInputElement>(null);
  const guestCount = useRef<HTMLInputElement>(null);
  const notes = useRef<HTMLTextAreaElement>(null);
  return { eventType, eventDate, budget, guestCount, notes };
}

function useEventFormFields(defaultToday: string) {
  const [eventType, setEventType] = useState("AI Workshop");
  const [eventDate, setEventDate] = useState(() => addDaysToIso(defaultToday, 14));
  const [budgetText, setBudgetText] = useState("45000");
  const [guestCountText, setGuestCountText] = useState("60");
  const [venueType, setVenueType] = useState<VenueType>("indoor");
  const [notes, setNotes] = useState("");
  const [simulateOutage, setSimulateOutage] = useState(false);
  const [errors, setErrors] = useState<FormErrors>({});
  const [errorVersion, setErrorVersion] = useState(0);
  return {
    eventType,
    setEventType,
    eventDate,
    setEventDate,
    budgetText,
    setBudgetText,
    guestCountText,
    setGuestCountText,
    venueType,
    setVenueType,
    notes,
    setNotes,
    simulateOutage,
    setSimulateOutage,
    errors,
    setErrors,
    errorVersion,
    setErrorVersion,
  };
}

export function useEventForm(
  defaultToday: string,
  onSubmit: (payload: EventFormSubmitPayload) => void
) {
  const f = useEventFormFields(defaultToday);
  const refs = useEventFormRefs();
  const focusField = (field: keyof FormErrors): void => {
    const refMap: Partial<Record<keyof FormErrors, React.RefObject<HTMLElement | null>>> = refs;
    refMap[field]?.current?.focus();
  };
  const applyPreset = (preset: PresetSpec): void => {
    f.setEventType(preset.eventType);
    f.setBudgetText(String(preset.budget));
    f.setGuestCountText(String(preset.guestCount));
    f.setVenueType(preset.venueType);
    f.setNotes(preset.notes);
    f.setErrors({});
  };
  const clearFieldError = (field: keyof FormErrors): void => {
    if (f.errors[field]) f.setErrors((prev) => ({ ...prev, [field]: undefined }));
  };
  const handleSubmit = (event: React.SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    const res = validateEventFormInput({
      eventType: f.eventType,
      eventDate: f.eventDate,
      budgetText: f.budgetText,
      guestCountText: f.guestCountText,
      venueType: f.venueType,
      notes: f.notes,
      defaultToday,
    });
    if (!res.ok) {
      f.setErrors(res.errors);
      f.setErrorVersion((v) => v + 1);
      return;
    }
    f.setErrors({});
    onSubmit({ ...res.data, simulateOutage: f.simulateOutage });
  };
  return { ...f, refs, focusField, applyPreset, clearFieldError, handleSubmit };
}
