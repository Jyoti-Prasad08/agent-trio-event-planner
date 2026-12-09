const ISO_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_24H_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * Formats an amount in Indian Rupees using the en-IN locale.
 */
export function formatInr(amount: number, maximumFractionDigits = 0): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: maximumFractionDigits > 0 ? maximumFractionDigits : 0,
    maximumFractionDigits,
  }).format(safeAmount);
}

/**
 * Formats a 24-hour HH:MM string into a 12-hour clock string (e.g., "09:00" -> "9:00 AM").
 */
export function formatTime12h(hhmm: string): string {
  const match = TIME_24H_REGEX.exec(hhmm.trim());
  if (!match) {
    return hhmm;
  }
  const hour24 = Number(match[1]);
  const minute = match[2] ?? "00";
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${String(hour12)}:${minute} ${period}`;
}

/**
 * Formats a YYYY-MM-DD calendar date into a human-readable UTC-stable display string.
 */
export function formatDisplayDate(isoDate: string): string {
  const match = ISO_DATE_REGEX.exec(isoDate.trim());
  if (!match) {
    return isoDate;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return isoDate;
  }
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(utcDate);
}
