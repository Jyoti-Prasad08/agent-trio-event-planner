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
 * Escapes untrusted text for safe inclusion inside Markdown table cells.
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
function escapeMarkdownInline(raw: string): string {
  return raw
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "\\`")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\s+/g, " ")
    .trim();
}

function formatExecutionModeLabel(mode: PlanResult["mode"]): string {
  if (mode === "fallback_track_a") return "Track A Deterministic Fallback";
  if (mode === "mixed") return "Agent Trio + Track A Mixed Fallback";
  return "Agent Trio";
}

export function buildMarkdownHeaderLines(result: PlanResult): string[] {
  const perGuest = result.input.guestCount > 0 ? result.input.budget / result.input.guestCount : 0;
  const modeLabel = formatExecutionModeLabel(result.mode);
  const statusLabel = result.converged
    ? "Converged (0 blocking violations)"
    : `Unresolved (${String(result.unresolved.length)} violation(s))`;
  const lines = [
    `# Event Plan: ${escapeMarkdownInline(result.input.eventType)}`,
    "",
    `- **Date:** ${escapeMarkdownInline(formatDisplayDate(result.input.eventDate))} (${escapeMarkdownInline(result.input.eventDate)})`,
    `- **Venue Type:** ${escapeMarkdownInline(result.input.venueType)}`,
    `- **Guest Count:** ${String(result.input.guestCount)}`,
    `- **Budget Cap:** ${escapeMarkdownInline(formatInr(result.input.budget))}`,
    `- **Per-Guest Budget:** ${escapeMarkdownInline(formatInr(perGuest, 2))}`,
    `- **Execution Mode:** ${modeLabel}`,
    `- **Verification Status:** ${statusLabel}`,
  ];
  if (result.input.notes && result.input.notes.trim().length > 0) {
    lines.push(`- **Notes:** ${escapeMarkdownInline(result.input.notes)}`);
  }
  return lines;
}

export function buildMarkdownScheduleLines(result: PlanResult): string[] {
  const lines = [
    "",
    "## Schedule",
    "",
    "| Time | Title | Category | Owner | Location | Notes |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  const sorted = [...result.plan.schedule].sort((a, b) =>
    a.startTime !== b.startTime
      ? a.startTime.localeCompare(b.startTime)
      : a.endTime.localeCompare(b.endTime)
  );
  for (const item of sorted) {
    const timeRange = `${formatTime12h(item.startTime)} – ${formatTime12h(item.endTime)} (${item.startTime}–${item.endTime})`;
    lines.push(
      `| ${escapeMarkdownCell(timeRange)} | ${escapeMarkdownCell(item.title)} | ${escapeMarkdownCell(item.category)} | ${escapeMarkdownCell(item.owner)} | ${escapeMarkdownCell(item.location)} | ${escapeMarkdownCell(item.note)} |`
    );
  }
  return lines;
}

export function buildMarkdownBudgetLines(result: PlanResult): string[] {
  const totalAllocated = result.plan.budget.reduce((sum, i) => sum + i.allocated, 0);
  const lines = [
    "",
    "## Budget Allocation",
    "",
    "| Category | Allocated | Share | Rationale |",
    "| --- | --- | --- | --- |",
  ];
  for (const item of result.plan.budget) {
    const pct =
      result.input.budget > 0
        ? `${((item.allocated / result.input.budget) * 100).toFixed(1)}%`
        : "0.0%";
    lines.push(
      `| ${escapeMarkdownCell(item.category)} | ${escapeMarkdownCell(formatInr(item.allocated))} | ${pct} | ${escapeMarkdownCell(item.rationale)} |`
    );
  }
  const totalPct =
    result.input.budget > 0
      ? `${((totalAllocated / result.input.budget) * 100).toFixed(1)}%`
      : "0.0%";
  lines.push(
    `| **Total Allocated** | **${escapeMarkdownCell(formatInr(totalAllocated))}** | ${totalPct} | Cap: ${escapeMarkdownCell(formatInr(result.input.budget))} |`
  );
  return lines;
}

function formatChecklistDueOffset(days: number): string {
  if (days === 0) {
    return "Event day (T+0d)";
  }
  return days < 0 ? `T${String(days)}d` : `T+${String(days)}d`;
}

export function buildMarkdownChecklistLines(result: PlanResult): string[] {
  const lines = [
    "",
    "## Checklist",
    "",
    "| Phase | Task | Owner | Due Offset | Lead Time | Dependencies | Notes |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const phase of PHASE_ORDER) {
    for (const item of result.plan.checklist.filter((c) => c.phase === phase)) {
      const deps = item.dependsOn.length > 0 ? item.dependsOn.join(", ") : "None";
      lines.push(
        `| ${escapeMarkdownCell(PHASE_LABELS[phase])} | ${escapeMarkdownCell(item.task)} | ${escapeMarkdownCell(item.owner)} | ${escapeMarkdownCell(formatChecklistDueOffset(item.dueOffsetDays))} | ${String(item.leadTimeDays)}d | ${escapeMarkdownCell(deps)} | ${escapeMarkdownCell(item.note)} |`
      );
    }
  }
  return lines;
}

export function buildMarkdownAuditLines(result: PlanResult): string[] {
  const lines = [
    "",
    "## Audit Trail",
    "",
    "| Round | Deterministic | LLM Findings | Firewall Dropped | Blocking | Warnings | Fallback |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const trace of result.roundTraces) {
    lines.push(
      `| ${String(trace.round)} | ${String(trace.deterministicViolationCount)} | ${String(trace.llmFindingCount)} | ${String(trace.firewallDroppedCount)} | ${String(trace.blockingCount)} | ${String(trace.warningCount)} | ${trace.fallbackUsed ? "Yes" : "No"} |`
    );
  }
  if (result.unresolved.length > 0) {
    lines.push("", "## Unresolved Violations", "");
    for (const v of result.unresolved) {
      lines.push(
        `- **[${escapeMarkdownInline(v.severity.toUpperCase())}] ${escapeMarkdownInline(v.rule)}**: ${escapeMarkdownInline(v.message)} (Fix: ${escapeMarkdownInline(v.suggestedFix)})`
      );
    }
  }
  return lines;
}
