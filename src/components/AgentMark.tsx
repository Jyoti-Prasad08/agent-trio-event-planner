"use client";

type AgentMarkRole = "mastermind" | "workhorse" | "devils_advocate";

export interface AgentMarkProps {
  agent: AgentMarkRole;
  size?: number;
}

/**
 * Distinct geometric inline SVG mark (hexagon, diamond, shield) rendered alongside
 * text labels so status and agent identity never rely solely on color.
 */
export function AgentMark({ agent, size = 18 }: Readonly<AgentMarkProps>): React.JSX.Element {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {agent === "mastermind" ? (
        <polygon points="12 2 20.66 7 20.66 17 12 22 3.34 17 3.34 7" />
      ) : null}
      {agent === "workhorse" ? (
        <rect x="5" y="5" width="14" height="14" rx="3" transform="rotate(45 12 12)" />
      ) : null}
      {agent === "devils_advocate" ? (
        <path d="M12 3L20 7v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V7l8-4z" />
      ) : null}
    </svg>
  );
}
