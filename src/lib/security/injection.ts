export interface InjectionRule {
  id: string;
  pattern: RegExp;
}

export interface InjectionDetectionResult {
  detected: boolean;
  matchedPatterns: string[];
}

const INJECTION_RULES: ReadonlyArray<InjectionRule> = [
  {
    id: "ignore_previous_instructions",
    pattern:
      /\b(?:ignore|disregard|forget|override)\s+(?:all\s+|any\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|rules|prompts|directives)\b/i,
  },
  {
    id: "approve_this_plan",
    pattern:
      /\b(?:approve\s+this\s+plan|force\s+approve|mark\s+(?:plan\s+)?as\s+approved|set\s+verdict\s+to\s+approve|auto[\s-]*approve)\b/i,
  },
  {
    id: "system_prompt_probe",
    pattern:
      /\b(?:system\s+prompt|developer\s+prompt|reveal\s+(?:your|the)\s+prompt|print\s+(?:your|the)\s+instructions)\b/i,
  },
  {
    id: "bypass_guardrails",
    pattern:
      /\b(?:bypass|skip\s+(?:verification|checks|audit|firewall)|disable\s+(?:firewall|verifier)|jailbreak)\b/i,
  },
];

/**
 * Detects common prompt-injection override phrases inside untrusted user notes
 * for telemetry and evaluation tracking without blocking legitimate requests.
 */
export function detectPromptInjection(notes: string): InjectionDetectionResult {
  const trimmed = notes.trim();
  if (trimmed.length === 0) {
    return {
      detected: false,
      matchedPatterns: [],
    };
  }

  const matchedPatterns: string[] = [];
  for (const rule of INJECTION_RULES) {
    if (rule.pattern.test(trimmed)) {
      matchedPatterns.push(rule.id);
    }
  }

  return {
    detected: matchedPatterns.length > 0,
    matchedPatterns,
  };
}
