import type { ChecklistPhase, PlanResult } from "../core/schemas";
import { formatDisplayDate, formatInr, formatTime12h } from "./format";

const PHASE_LABELS: Readonly<Record<ChecklistPhase, string>> = {
  "pre-event": "Pre-Event",
  "day-before": "Day Before",
  "event-day": "Event Day",
  "post-event": "Post-Event",
};

const PHASE_ORDER: readonly ChecklistPhase[] = [
  "pre-event",
  "day-before",
  "event-day",
  "post-event",
];

/**
 * Escapes untrusted text for safe inclusion inside Markdown table cells,
 * preventing pipe, newline, backtick, and HTML/tag injection.
 */
export function escapeMarkdownCell(raw: string): string {
  const escaped = raw
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/\|/g, "\\|")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\s+/g, " ")
    .trim();
  return /^[=+@]/.test(escaped) ? `\\${escaped}` : escaped;
}

/**
 * Escapes untrusted text for safe inline Markdown prose or list items.
 */
export function escapeMarkdownInline(raw: string): string {
  return raw
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Exports a verified PlanResult to a safe, injection-hardened Markdown document.
 */
export function exportToMarkdown(result: PlanResult): string {
  const lines: string[] = [];
  const totalAllocated = result.plan.budget.reduce(
    (sum, item) => sum + item.allocated,
    0
  );
  const perGuest =
    result.input.guestCount > 0
      ? result.input.budget / result.input.guestCount
      : 0;

  lines.push(`# Event Plan: ${escapeMarkdownInline(result.input.eventType)}`);
  lines.push("");
  lines.push(
    `- **Date:** ${escapeMarkdownInline(formatDisplayDate(result.input.eventDate))} (${escapeMarkdownInline(result.input.eventDate)})`
  );
  lines.push(`- **Venue Type:** ${escapeMarkdownInline(result.input.venueType)}`);
  lines.push(`- **Guest Count:** ${result.input.guestCount}`);
  lines.push(`- **Budget Cap:** ${escapeMarkdownInline(formatInr(result.input.budget))}`);
  lines.push(`- **Per-Guest Budget:** ${escapeMarkdownInline(formatInr(perGuest, 2))}`);
  lines.push(
    `- **Execution Mode:** ${result.mode === "fallback_track_a" ? "Track A Deterministic Fallback" : "Agent Trio"}`
  );
  lines.push(
    `- **Verification Status:** ${result.converged ? "Converged (0 blocking violations)" : `Unresolved (${result.unresolved.length} violation(s))`}`
  );
  if (result.input.notes && result.input.notes.trim().length > 0) {
    lines.push(`- **Notes:** ${escapeMarkdownInline(result.input.notes)}`);
  }

  lines.push("");
  lines.push("## Schedule");
  lines.push("");
  lines.push("| Time | Title | Category | Owner | Location | Notes |");
  lines.push("| --- | --- | --- | --- | --- | --- |");

  const sortedSchedule = [...result.plan.schedule].sort((a, b) =>
    a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.endTime.localeCompare(b.endTime)
  );
  for (const item of sortedSchedule) {
    const timeRange = `${formatTime12h(item.startTime)} – ${formatTime12h(item.endTime)} (${item.startTime}–${item.endTime})`;
    lines.push(
      `| ${escapeMarkdownCell(timeRange)} | ${escapeMarkdownCell(item.title)} | ${escapeMarkdownCell(item.category)} | ${escapeMarkdownCell(item.owner)} | ${escapeMarkdownCell(item.location)} | ${escapeMarkdownCell(item.note)} |`
    );
  }

  lines.push("");
  lines.push("## Budget Allocation");
  lines.push("");
  lines.push("| Category | Allocated | Share | Rationale |");
  lines.push("| --- | --- | --- | --- |");

  for (const item of result.plan.budget) {
    const pct =
      result.input.budget > 0
        ? `${((item.allocated / result.input.budget) * 100).toFixed(1)}%`
        : "0.0%";
    lines.push(
      `| ${escapeMarkdownCell(item.category)} | ${escapeMarkdownCell(formatInr(item.allocated))} | ${pct} | ${escapeMarkdownCell(item.rationale)} |`
    );
  }
  lines.push(
    `| **Total Allocated** | **${escapeMarkdownCell(formatInr(totalAllocated))}** | ${result.input.budget > 0 ? `${((totalAllocated / result.input.budget) * 100).toFixed(1)}%` : "0.0%"} | Cap: ${escapeMarkdownCell(formatInr(result.input.budget))} |`
  );

  lines.push("");
  lines.push("## Checklist");
  lines.push("");
  lines.push("| Phase | Task | Owner | Due Offset | Lead Time | Dependencies | Notes |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");

  for (const phase of PHASE_ORDER) {
    const phaseItems = result.plan.checklist.filter((c) => c.phase === phase);
    for (const item of phaseItems) {
      const deps =
        item.dependsOn.length > 0 ? item.dependsOn.join(", ") : "None";
      const dueStr =
        item.dueOffsetDays === 0
          ? "Event day (T+0d)"
          : item.dueOffsetDays < 0
            ? `T${item.dueOffsetDays}d`
            : `T+${item.dueOffsetDays}d`;
      lines.push(
        `| ${escapeMarkdownCell(PHASE_LABELS[phase])} | ${escapeMarkdownCell(item.task)} | ${escapeMarkdownCell(item.owner)} | ${escapeMarkdownCell(dueStr)} | ${item.leadTimeDays}d | ${escapeMarkdownCell(deps)} | ${escapeMarkdownCell(item.note)} |`
      );
    }
  }

  lines.push("");
  lines.push("## Audit Trail");
  lines.push("");
  lines.push("| Round | Deterministic | LLM Findings | Firewall Dropped | Blocking | Warnings | Fallback |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- |");
  for (const trace of result.roundTraces) {
    lines.push(
      `| ${trace.round} | ${trace.deterministicViolationCount} | ${trace.llmFindingCount} | ${trace.firewallDroppedCount} | ${trace.blockingCount} | ${trace.warningCount} | ${trace.fallbackUsed ? "Yes" : "No"} |`
    );
  }

  if (result.unresolved.length > 0) {
    lines.push("");
    lines.push("## Unresolved Violations");
    lines.push("");
    for (const violation of result.unresolved) {
      lines.push(
        `- **[${escapeMarkdownInline(violation.severity.toUpperCase())}] ${escapeMarkdownInline(violation.rule)}**: ${escapeMarkdownInline(violation.message)} (Fix: ${escapeMarkdownInline(violation.suggestedFix)})`
      );
    }
  }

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
  // Strip any remaining ASCII control chars (0x00-0x1F, 0x7F)
  return escaped.replace(/[\u0000-\u001F\u007F]/g, "");
}

function formatIcsDateTime(isoDate: string, hhmm: string): string {
  const datePart = isoDate.replace(/[^0-9]/g, "").slice(0, 8).padEnd(8, "0");
  const timePart = `${hhmm.replace(/[^0-9]/g, "").slice(0, 4).padEnd(4, "0")}00`;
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

  const dtStamp = `${result.today.replace(/[^0-9]/g, "").slice(0, 8)}T000000Z`;
  const sortedSchedule = [...result.plan.schedule].sort((a, b) =>
    a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.endTime.localeCompare(b.endTime)
  );

  for (const item of sortedSchedule) {
    const safeId = escapeIcsText(item.id).replace(/[^A-Za-z0-9_-]/g, "");
    const safeDate = result.input.eventDate.replace(/[^0-9]/g, "");
    const descriptionParts = [
      `Event: ${result.input.eventType}`,
      `Category: ${item.category}`,
      `Owner: ${item.owner}`,
      item.note ? `Note: ${item.note}` : "",
    ].filter((part) => part.length > 0);

    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${safeId || "sch"}-${safeDate}@agent-trio.local`);
    lines.push(`DTSTAMP:${dtStamp}`);
    lines.push(`DTSTART:${formatIcsDateTime(result.input.eventDate, item.startTime)}`);
    lines.push(`DTEND:${formatIcsDateTime(result.input.eventDate, item.endTime)}`);
    lines.push(`SUMMARY:${escapeIcsText(`${result.input.eventType}: ${item.title}`)}`);
    lines.push(`LOCATION:${escapeIcsText(item.location)}`);
    lines.push(`CATEGORIES:${escapeIcsText(item.category.toUpperCase())}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descriptionParts.join(" | "))}`);
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/**
 * Triggers a client-side file download using a temporary Blob object URL.
 */
export function triggerDownload(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
