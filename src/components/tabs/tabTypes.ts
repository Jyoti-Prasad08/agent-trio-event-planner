import type { Violation } from "../../lib/core/schemas";

export type PlanTabId = "schedule" | "budget" | "checklist" | "audit" | "scenarios";

export function formatDueOffset(days: number): string {
  if (days === 0) {
    return "Event day (T+0d)";
  }
  return days < 0 ? `T${String(days)}d` : `T+${String(days)}d`;
}

export function handleInspectKeyDown(
  event: React.KeyboardEvent<HTMLButtonElement>,
  itemId: string,
  onSelectItem: (itemId: string) => void
): void {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    onSelectItem(itemId);
  }
}

export function buildViolationsByItemId(violations: Violation[]): ReadonlyMap<string, Violation[]> {
  const map = new Map<string, Violation[]>();
  for (const violation of violations) {
    for (const itemId of violation.itemIds) {
      const list = map.get(itemId);
      if (list) {
        list.push(violation);
      } else {
        map.set(itemId, [violation]);
      }
    }
  }
  return map;
}
