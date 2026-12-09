import { type ChecklistPhase, type ScheduleCategory, sanitizeNotes } from "../schemas";

export interface SafeNotePreferences {
  isVegetarianOrVegan: boolean;
  wantsLivestream: boolean;
  durationMode: "standard" | "half_day" | "two_hour";
}

export interface BudgetTemplateEntry {
  id: string;
  category: string;
  weight: number;
  rationale: string;
  isCatering?: boolean;
  isContingency?: boolean;
  isAv?: boolean;
  isSafety?: boolean;
}

export interface ScheduleTemplateEntry {
  offsetStartMins: number;
  durationMins: number;
  title: string;
  owner: string;
  location: string;
  category: ScheduleCategory;
  note: string;
}

export interface ChecklistDraft {
  key: string;
  phase: ChecklistPhase;
  task: string;
  owner: string;
  nominalOffsetDays: number;
  nominalLeadDays: number;
  dependsOnKeys: string[];
  note: string;
}

const VEGETARIAN_VEGAN_REGEX = /\b(vegetarian|veg\s*only|pure\s*veg|vegan|plant[\s-]*based)\b/i;
const LIVESTREAM_REGEX =
  /\b(livestream|live[\s-]*stream|youtube\s*live|zoom|webinar|hybrid\s*stream|remote\s*stream)\b/i;
const TWO_HOUR_REGEX = /\b(2[\s-]*hour|two[\s-]*hour|120[\s-]*min)\b/i;
const HALF_DAY_REGEX = /\b(half[\s-]*day|4[\s-]*hour|four[\s-]*hour)\b/i;

export function extractSafeNotePreferences(notes?: string): SafeNotePreferences {
  const safe = sanitizeNotes(notes ?? "");
  const isVegetarianOrVegan = VEGETARIAN_VEGAN_REGEX.test(safe);
  const wantsLivestream = LIVESTREAM_REGEX.test(safe);
  let durationMode: SafeNotePreferences["durationMode"] = "standard";
  if (TWO_HOUR_REGEX.test(safe)) {
    durationMode = "two_hour";
  } else if (HALF_DAY_REGEX.test(safe)) {
    durationMode = "half_day";
  }
  return {
    isVegetarianOrVegan,
    wantsLivestream,
    durationMode,
  };
}
