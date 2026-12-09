import type { PlanResult, ScheduleItem } from "../core/schemas";
import {
  buildMarkdownAuditLines,
  buildMarkdownBudgetLines,
  buildMarkdownChecklistLines,
  buildMarkdownHeaderLines,
  buildMarkdownScheduleLines,
  escapeMarkdownCell,
} from "./markdownSections";

export { escapeMarkdownCell };

/**
 * Exports a verified PlanResult to a safe, injection-hardened Markdown document.
 */
export function exportToMarkdown(result: PlanResult): string {
  const lines = [
    ...buildMarkdownHeaderLines(result),
    ...buildMarkdownScheduleLines(result),
    ...buildMarkdownBudgetLines(result),
    ...buildMarkdownChecklistLines(result),
    ...buildMarkdownAuditLines(result),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * Escapes RFC 5545 TEXT values to neutralize CRLF, semicolon, comma,
 * backslash, and control-character property injection.
 */
export function escapeIcsText(raw: string): string {
  const normalizedNewlines = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const escaped = normalizedNewlines
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
  return escaped.replace(/[\u0000-\u001F\u007F]/g, "");
}

function formatIcsDateTime(isoDate: string, hhmm: string): string {
  const datePart = isoDate.replace(/\D/g, "").slice(0, 8).padEnd(8, "0");
  const timePart = `${hhmm.replace(/\D/g, "").slice(0, 4).padEnd(4, "0")}00`;
  return `${datePart}T${timePart}`;
}

function foldIcsLine(line: string): string {
  const maxLen = 75;
  if (line.length <= maxLen) {
    return line;
  }
  const chunks: string[] = [line.slice(0, maxLen)];
  let index = maxLen;
  while (index < line.length) {
    chunks.push(` ${line.slice(index, index + maxLen - 1)}`);
    index += maxLen - 1;
  }
  return chunks.join("\r\n");
}

function buildIcsEventLines(item: ScheduleItem, result: PlanResult, dtStamp: string): string[] {
  const safeId = escapeIcsText(item.id).replace(/[^A-Za-z0-9_-]/g, "") || "sch";
  const safeDate = result.input.eventDate.replace(/\D/g, "");
  const descriptionParts = [
    `Event: ${result.input.eventType}`,
    `Category: ${item.category}`,
    `Owner: ${item.owner}`,
    item.note ? `Note: ${item.note}` : "",
  ].filter((part) => part.length > 0);
  const summaryText = `${result.input.eventType}: ${item.title}`;

  return [
    "BEGIN:VEVENT",
    `UID:${safeId}-${safeDate}@agent-trio.local`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${formatIcsDateTime(result.input.eventDate, item.startTime)}`,
    `DTEND:${formatIcsDateTime(result.input.eventDate, item.endTime)}`,
    `SUMMARY:${escapeIcsText(summaryText)}`,
    `LOCATION:${escapeIcsText(item.location)}`,
    `CATEGORIES:${escapeIcsText(item.category.toUpperCase())}`,
    `DESCRIPTION:${escapeIcsText(descriptionParts.join(" | "))}`,
    "END:VEVENT",
  ];
}

/**
 * Exports the verified event schedule as an RFC 5545 compliant .ics calendar file.
 */
export function exportToICS(result: PlanResult): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//The Agent Trio//Event Planner//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(result.input.eventType)}`,
  ];

  const dtStamp = `${result.today.replace(/\D/g, "").slice(0, 8)}T000000Z`;
  const sortedSchedule = [...result.plan.schedule].sort((a, b) =>
    a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.endTime.localeCompare(b.endTime)
  );

  for (const item of sortedSchedule) {
    lines.push(...buildIcsEventLines(item, result, dtStamp));
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/**
 * Triggers a client-side file download using a temporary Blob object URL.
 */
export function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
