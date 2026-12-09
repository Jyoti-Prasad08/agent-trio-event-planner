import { type Archetype, isValidCalendarDate } from "./schemas";

const TIME_24H_STRICT_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

const ARCHETYPE_RULES: ReadonlyArray<{ archetype: Archetype; pattern: RegExp }> = [
  {
    archetype: "wedding",
    pattern:
      /\b(wedding|marriage|sangeet|reception|mehendi|mehndi|haldi|engagement|bridal|shaadi|nikah|baraat)\b/i,
  },
  {
    archetype: "birthday",
    pattern:
      /\b(birthday|bday|b-day|anniversary|sweet\s*16|sweet\s*sixteen|quinceanera|baby\s*shower|milestone\s*party)\b/i,
  },
  {
    archetype: "workshop",
    pattern:
      /\b(workshop|hackathon|bootcamp|boot\s*camp|seminar|training|masterclass|tutorial|hands-on|study\s*jam|coding\s*jam|clinic|lab)\b/i,
  },
  {
    archetype: "fest",
    pattern:
      /\b(fest|festival|concert|carnival|fete|cultural\s*night|freshers|farewell|prom|gala|dj\s*night|music\s*night|annual\s*day|sports\s*day|mela|fair|expo|exhibition)\b/i,
  },
  {
    archetype: "corporate",
    pattern:
      /\b(corporate|conference|summit|off-?site|town\s*hall|townhall|keynote|product\s*launch|board\s*meeting|team\s*building|retreat|symposium|all-hands|investor)\b/i,
  },
  {
    archetype: "community",
    pattern:
      /\b(community|neighborhood|neighbourhood|charity|fundraiser|blood\s*drive|clean-?up|volunteer|potluck|block\s*party|club|rwa|society|civic|ngo|awareness|meetup)\b/i,
  },
];

/**
 * Parses a strict YYYY-MM-DD calendar date string into integer days since 1970-01-01
 * using pure proleptic Gregorian arithmetic (zero Date() usage).
 */
export function parseIsoDateToUtcDay(isoDate: string): number {
  if (!isValidCalendarDate(isoDate)) {
    throw new Error(`Invalid ISO date (expected valid YYYY-MM-DD): "${isoDate}"`);
  }

  const [yearStr, monthStr, dayStr] = isoDate.split("-");
  let y = Number(yearStr);
  const m = Number(monthStr);
  const d = Number(dayStr);

  y -= m <= 2 ? 1 : 0;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/**
 * Returns signed calendar day difference (toIso - fromIso).
 * Example: diffDays(today, eventDate) === daysUntilEvent.
 */
export function diffDays(fromIso: string, toIso: string): number {
  return parseIsoDateToUtcDay(toIso) - parseIsoDateToUtcDay(fromIso);
}

/**
 * Returns the deterministic Gregorian weekday name for a YYYY-MM-DD string.
 * Unix epoch 1970-01-01 (day 0) was a Thursday (index 4).
 */
export function getWeekdayName(isoDate: string): string {
  const utcDay = parseIsoDateToUtcDay(isoDate);
  const index = (((utcDay + 4) % 7) + 7) % 7;
  const weekday = WEEKDAY_NAMES[index];
  if (weekday === undefined) {
    throw new Error(`Failed to compute weekday for date: "${isoDate}"`);
  }
  return weekday;
}

/**
 * Strictly parses a 24-hour HH:MM string (00:00..23:59) into minutes since midnight.
 * Returns null for invalid formats or out-of-range times.
 */
export function parseTimeToMinutes(hhmm: string): number | null {
  if (!TIME_24H_STRICT_REGEX.test(hhmm)) {
    return null;
  }
  const [hourStr, minStr] = hhmm.split(":");
  const hours = Number(hourStr);
  const minutes = Number(minStr);
  return hours * 60 + minutes;
}

/**
 * Formats integer minutes since midnight (0..1439) into strict 24-hour HH:MM format.
 */
export function minutesToHHMM(mins: number): string {
  if (!Number.isInteger(mins) || mins < 0 || mins > 1439) {
    throw new RangeError(`Minutes must be an integer in [0, 1439], received: ${mins}`);
  }
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * Returns true if eventDate is strictly earlier than the injected today (YYYY-MM-DD).
 */
export function isPastDate(eventDate: string, today: string): boolean {
  return parseIsoDateToUtcDay(eventDate) < parseIsoDateToUtcDay(today);
}

/**
 * Maps a free-text event type into one of the canonical Archetype values.
 */
export function classifyArchetype(eventType: string): Archetype {
  const normalized = eventType.trim().toLowerCase();
  for (const rule of ARCHETYPE_RULES) {
    if (rule.pattern.test(normalized)) {
      return rule.archetype;
    }
  }
  return "community";
}
