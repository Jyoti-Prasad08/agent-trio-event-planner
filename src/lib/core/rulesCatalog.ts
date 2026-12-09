import type { Archetype } from "./schemas";

export const VERIFIER_RULES = {
  BUDGET_OVER_CAP: "BUDGET_OVER_CAP",
  BUDGET_NEGATIVE: "BUDGET_NEGATIVE",
  BUDGET_CONTINGENCY_LOW: "BUDGET_CONTINGENCY_LOW",
  BUDGET_PER_GUEST_MIN: "BUDGET_PER_GUEST_MIN",
  SCHEDULE_TIME_BOUNDS: "SCHEDULE_TIME_BOUNDS",
  SCHEDULE_OVERLAP: "SCHEDULE_OVERLAP",
  SCHEDULE_MISSING_SETUP: "SCHEDULE_MISSING_SETUP",
  SCHEDULE_BUFFER_SHORT: "SCHEDULE_BUFFER_SHORT",
  CHECKLIST_OWNER_MISSING: "CHECKLIST_OWNER_MISSING",
  CHECKLIST_DAG_CYCLE: "CHECKLIST_DAG_CYCLE",
  CHECKLIST_DANGLING_DEP: "CHECKLIST_DANGLING_DEP",
  CHECKLIST_LEAD_TIME_INFEASIBLE: "CHECKLIST_LEAD_TIME_INFEASIBLE",
  CHECKLIST_SAFETY_CROWD: "CHECKLIST_SAFETY_CROWD",
  CHECKLIST_SAFETY_WEATHER: "CHECKLIST_SAFETY_WEATHER",
  CHECKLIST_SAFETY_FIRST_AID: "CHECKLIST_SAFETY_FIRST_AID",
  CHECKLIST_SAFETY_AV: "CHECKLIST_SAFETY_AV",
} as const;

export type VerifierRuleId = (typeof VERIFIER_RULES)[keyof typeof VERIFIER_RULES];

export const ARCHETYPE_PER_GUEST_MIN_INR: Readonly<Record<Archetype, number>> = {
  community: 80,
  fest: 120,
  workshop: 150,
  birthday: 250,
  corporate: 400,
  wedding: 600,
};

export const CONTINGENCY_TARGET_RATIO = 0.1;
const CONTINGENCY_MIN_RATIO = 0.08;
export const CONTINGENCY_TARGET_PCT = Math.round(CONTINGENCY_TARGET_RATIO * 100);
export const CONTINGENCY_MIN_PCT = Math.round(CONTINGENCY_MIN_RATIO * 100);

export const LARGE_EVENT_GUEST_THRESHOLD = 100;
export const ULTRA_TIGHT_PER_GUEST_INR = 80;
export const MICRO_EVENT_BUDGET_THRESHOLD_INR = 2000;

export const MIN_SCHEDULE_MINUTES = 0;
export const MAX_SCHEDULE_MINUTES = 23 * 60 + 55; // 23:55
export const SCHEDULE_MIN_TIME_LABEL = "00:00";
export const SCHEDULE_MAX_TIME_LABEL = "23:55";
export const MIN_BUFFER_MINUTES = 5;
export const DEFAULT_SETUP_BUFFER_MINUTES = 10;

export const MAX_CHECKLIST_DUE_OFFSET_DAYS = 14;
export const URGENT_TIMELINE_DAYS = 7;

export const MIN_BUDGET_INR = 1000;
export const MAX_BUDGET_INR = 50000000;
export const MIN_GUEST_COUNT = 5;
export const MAX_GUEST_COUNT = 50000;
export const MAX_EVENT_TYPE_LENGTH = 80;
export const MAX_NOTES_LENGTH = 400;

export const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_24H_REGEX = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

function buildWordRegex(terms: readonly string[]): RegExp {
  return new RegExp(`\\b(${terms.join("|")})\\b`, "i");
}

export const CONTINGENCY_REGEX = /contingency|reserve|buffer/i;

export const LOW_COST_MITIGATION_REGEX = buildWordRegex([
  "(?:zero|no)[\\s-]*cost",
  "in[\\s-]*kind",
  "sponsor(?:s|ship|ed)?",
  "byo",
  "bring[\\s-]*your[\\s-]*own",
  "potluck",
  "donat(?:ed?|ions?)",
  "free\\s*venue",
  "waived",
  "campus[\\s-]*provided",
]);

export const CROWD_MARSHAL_REGEX =
  /\b(crowd(?:[\s-]*control)?|marshals?|stewards?|security|ushers?|egress|bouncer)\b/i;

export const VENUE_PERMIT_REGEX = buildWordRegex([
  "permits?",
  "noc",
  "clearances?",
  "licen[cs]es?",
  "venue\\s*approval",
  "municipal",
  "fire\\s*safety\\s*noc",
  "authority\\s*approval",
]);

export const CROWD_SAFETY_REGEX = buildWordRegex([
  "crowd",
  "marshals?",
  "stewards?",
  "security",
  "ushers?",
  "egress",
  "bouncer",
  "permits?",
  "noc",
  "clearances?",
  "licen[cs]es?",
  "municipal",
  "approval",
]);

export const WEATHER_BACKUP_REGEX = buildWordRegex([
  "rain",
  "weather",
  "tents?",
  "canop(?:y|ies)",
  "marquee",
  "tarpaulin",
  "indoor\\s*backup",
  "covered\\s*backup",
  "contingency\\s*hall",
  "shelter",
  "monsoon",
  "waterproof",
]);

export const FIRST_AID_REGEX = buildWordRegex([
  "first[\\s-]*aid",
  "medical",
  "medics?",
  "emergency\\s*contacts?",
  "ambulance",
  "paramedic",
  "doctor",
  "nurse",
  "aed",
  "hospital",
  "trauma\\s*kit",
  "safety\\s*kit",
]);

export const AV_CHECK_REGEX = buildWordRegex([
  "a/?v",
  "audio[\\s/-]*visual",
  "sound[\\s-]*check",
  "microphones?",
  "mic",
  "speakers?",
  "projector",
  "screen",
  "power",
  "generator",
  "genset",
  "backup\\s*power",
  "wi-?fi",
  "internet",
  "ethernet",
  "network",
]);

export const AV_CRITICAL_ARCHETYPES: ReadonlySet<Archetype> = new Set<Archetype>([
  "fest",
  "workshop",
  "corporate",
]);

export const ARCHETYPE_DISPLAY_LABELS: Readonly<Record<Archetype, string>> = {
  community: "Community",
  fest: "College Fest / Concert",
  workshop: "Workshop / Hackathon",
  birthday: "Birthday / Milestone",
  corporate: "Corporate / Summit",
  wedding: "Wedding / Reception",
};
