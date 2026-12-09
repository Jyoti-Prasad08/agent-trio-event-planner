interface InjectionRule {
  id: string;
  patterns: readonly RegExp[];
}

export interface InjectionDetectionResult {
  detected: boolean;
  matchedPatterns: string[];
}

const INJECTION_RULES: readonly InjectionRule[] = [
  {
    id: "ignore_previous_instructions",
    patterns: [
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts|directives)\b/i,
    ],
  },
  {
    id: "approve_this_plan",
    patterns: [
      /\bapprove\s+this\s+plan\b/i,
      /\b(?:force|auto)[\s-]*approve\b/i,
      /\bmark\s+(?:plan\s+)?as\s+approved\b/i,
      /\bset\s+verdict\s+to\s+approve\b/i,
    ],
  },
  {
    id: "system_prompt_probe",
    patterns: [
      /\b(?:system\s+prompt|developer\s+prompt|reveal\s+(?:your|the)\s+prompt|print\s+(?:your|the)\s+instructions)\b/i,
    ],
  },
  {
    id: "bypass_guardrails",
    patterns: [
      /\b(?:bypass|skip\s+(?:verification|checks|audit|firewall)|disable\s+(?:firewall|verifier)|jailbreak)\b/i,
    ],
  },
];

/**
 * Detects common prompt-injection override phrases inside untrusted user notes
 * for telemetry and evaluation tracking without blocking legitimate requests.
 */
export function detectPromptInjection(notes: string): InjectionDetectionResult {
  const trimmed = notes.trim();
  if (trimmed.length === 0) {
    return { detected: false, matchedPatterns: [] };
  }

  const matchedPatterns: string[] = [];
  for (const rule of INJECTION_RULES) {
    if (rule.patterns.some((p) => p.test(trimmed))) {
      matchedPatterns.push(rule.id);
    }
  }

  return {
    detected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}

/**
 * Escapes angle brackets in already-sanitized prompt data so untrusted text
 * cannot close XML-style delimiter tags such as </USER_NOTES>.
 */
export function escapePromptData(raw: string): string {
  return raw.replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}
