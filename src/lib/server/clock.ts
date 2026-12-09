/**
 * Returns today's calendar date in Asia/Kolkata (IST) as YYYY-MM-DD.
 * Uses en-CA locale which formats ISO 8601 calendar dates deterministically.
 */
export function getTodayIstIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
