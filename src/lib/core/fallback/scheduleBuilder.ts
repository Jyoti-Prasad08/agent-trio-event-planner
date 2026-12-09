import { minutesToHHMM, parseTimeToMinutes } from "../dates";
import { DEFAULT_SETUP_BUFFER_MINUTES, MAX_SCHEDULE_MINUTES } from "../rulesCatalog";
import type { Archetype, EventInput, ScheduleItem } from "../schemas";
import {
  type ScheduleTemplateContext,
  getHalfDaySchedule,
  getTwoHourSchedule,
} from "./scheduleShortTemplates";
import {
  getFestStandardSchedule,
  getWeddingStandardSchedule,
  getWorkshopStandardSchedule,
} from "./scheduleStandardA";
import {
  getBirthdayStandardSchedule,
  getCommunityStandardSchedule,
  getCorporateStandardSchedule,
} from "./scheduleStandardB";
import type { SafeNotePreferences, ScheduleTemplateEntry } from "./types";

const STANDARD_START_MINUTES: Readonly<Record<Archetype, number>> = {
  fest: 9 * 60,
  workshop: 8 * 60 + 30,
  wedding: 8 * 60,
  corporate: 8 * 60,
  birthday: 15 * 60,
  community: 7 * 60 + 30,
};

const STANDARD_SCHEDULE_BUILDERS: Readonly<
  Record<Archetype, (ctx: ScheduleTemplateContext) => ScheduleTemplateEntry[]>
> = {
  fest: getFestStandardSchedule,
  workshop: getWorkshopStandardSchedule,
  wedding: getWeddingStandardSchedule,
  corporate: getCorporateStandardSchedule,
  birthday: getBirthdayStandardSchedule,
  community: getCommunityStandardSchedule,
};

function getBaseStartMinutes(
  archetype: Archetype,
  durationMode: SafeNotePreferences["durationMode"]
): number {
  if (durationMode === "two_hour") {
    return archetype === "birthday" || archetype === "fest" ? 17 * 60 : 9 * 60;
  }
  if (durationMode === "half_day") {
    return archetype === "birthday" ? 15 * 60 : 8 * 60 + 30;
  }
  return STANDARD_START_MINUTES[archetype];
}

function buildScheduleContext(
  venueType: EventInput["venueType"],
  prefs: SafeNotePreferences
): ScheduleTemplateContext {
  let locationSuffix = " (Main Indoor Hall)";
  if (venueType === "outdoor") {
    locationSuffix = " (Outdoor Grounds)";
  } else if (venueType === "hybrid") {
    locationSuffix = " (Indoor + Outdoor Courtyard)";
  }
  return {
    locationSuffix,
    vegTag: prefs.isVegetarianOrVegan ? " Vegetarian/vegan menu verified." : "",
    streamTag: prefs.wantsLivestream ? " Livestream feed & audio sync active." : "",
  };
}

function enforceBuffers(items: ScheduleItem[]): void {
  const buf = DEFAULT_SETUP_BUFFER_MINUTES;
  for (let i = 1; i < items.length; i += 1) {
    const prev = items[i - 1];
    const curr = items[i];
    if (prev === undefined || curr === undefined) {
      continue;
    }
    const prevEnd = parseTimeToMinutes(prev.endTime) ?? 0;
    const currStart = parseTimeToMinutes(curr.startTime) ?? 0;
    const currEnd = parseTimeToMinutes(curr.endTime) ?? 0;
    if (currStart - prevEnd < buf) {
      const shiftedStart = Math.min(23 * 60 + 40, prevEnd + buf);
      const dur = Math.max(buf, currEnd - currStart);
      const shiftedEnd = Math.min(MAX_SCHEDULE_MINUTES, shiftedStart + dur);
      curr.startTime = minutesToHHMM(shiftedStart);
      curr.endTime = minutesToHHMM(shiftedEnd);
    }
  }
}

function selectScheduleTemplates(
  input: EventInput,
  archetype: Archetype,
  prefs: SafeNotePreferences
): ScheduleTemplateEntry[] {
  const ctx = buildScheduleContext(input.venueType, prefs);
  if (prefs.durationMode === "two_hour") {
    return getTwoHourSchedule(archetype, ctx);
  }
  if (prefs.durationMode === "half_day") {
    return getHalfDaySchedule(archetype, ctx);
  }
  return STANDARD_SCHEDULE_BUILDERS[archetype](ctx);
}

export function buildScheduleItems(
  input: EventInput,
  archetype: Archetype,
  prefs: SafeNotePreferences
): ScheduleItem[] {
  const baseMins = getBaseStartMinutes(archetype, prefs.durationMode);
  const templates = selectScheduleTemplates(input, archetype, prefs);
  const items: ScheduleItem[] = templates.map((tpl, index) => {
    const startMins = Math.min(23 * 60 + 20, baseMins + tpl.offsetStartMins);
    const endMins = Math.min(MAX_SCHEDULE_MINUTES - 5, startMins + tpl.durationMins);
    return {
      id: `sch-${String(index + 1)}`,
      startTime: minutesToHHMM(startMins),
      endTime: minutesToHHMM(endMins),
      title: tpl.title,
      owner: tpl.owner,
      location: tpl.location,
      category: tpl.category,
      note: tpl.note,
    };
  });
  enforceBuffers(items);
  return items;
}
