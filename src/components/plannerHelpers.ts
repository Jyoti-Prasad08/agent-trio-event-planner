import type { PlanStreamEvent } from "../lib/agents/orchestrator";

export function toSafeSlug(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "");
  let end = normalized.length;
  while (end > 0 && normalized[end - 1] === "-") {
    end -= 1;
  }
  return normalized.slice(0, end) || "event-plan";
}

function collectFieldErrorMessages(fieldErrors: unknown): string[] {
  if (typeof fieldErrors !== "object" || fieldErrors === null) {
    return [];
  }
  const messages: string[] = [];
  for (const value of Object.values(fieldErrors as Record<string, unknown>)) {
    if (!Array.isArray(value)) {
      continue;
    }
    for (const item of value) {
      if (typeof item === "string" && item.trim().length > 0) {
        messages.push(item);
      }
    }
  }
  return messages;
}

export function extractApiErrorMessage(payload: unknown, status: number): string {
  if (typeof payload !== "object" || payload === null) {
    return `Request failed with status ${String(status)}.`;
  }
  const record = payload as Record<string, unknown>;
  const baseError =
    typeof record.error === "string"
      ? record.error
      : `Request failed with status ${String(status)}.`;
  const messages = collectFieldErrorMessages(record.fieldErrors);
  return messages.length > 0 ? `${baseError} ${messages.join(" ")}` : baseError;
}

function emitNdjsonLines(text: string, onEvent: (event: PlanStreamEvent) => void): void {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      onEvent(JSON.parse(trimmed) as PlanStreamEvent);
    }
  }
}

export async function readNdjsonStream(
  response: Response,
  onEvent: (event: PlanStreamEvent) => void
): Promise<void> {
  if (!response.body) {
    emitNdjsonLines(await response.text(), onEvent);
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    emitNdjsonLines(lines.join("\n"), onEvent);
  }
  emitNdjsonLines(buffer, onEvent);
}
