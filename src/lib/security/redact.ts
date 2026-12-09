const GEMINI_KEY_REGEX = /AIza[0-9A-Za-z_-]{8,}/g;
const BEARER_TOKEN_REGEX = /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const QUERY_KEY_REGEX = /([?&](?:api_?key|key)=)([^&\s"'`<>]+)/gi;
const KEY_ASSIGNMENT_REGEX = /(\b(?:api_?key|x-goog-api-key|authorization)\s*[=:]\s*)([^\r\n&"',;]+)/gi;
const STACK_FRAME_REGEX = /\r?\n\s*at\s+[^\r\n]*/g;
const MULTI_NEWLINE_REGEX = /\n{2,}/g;

/**
 * Converts an unknown error or value to a string without leaking stack traces,
 * Gemini API keys, Bearer tokens, or query key parameters.
 */
export function redactSecrets(input: unknown): string {
  const raw = extractSafeMessage(input);
  if (raw.length === 0) {
    return "";
  }

  return raw
    .replace(STACK_FRAME_REGEX, "")
    .replace(QUERY_KEY_REGEX, "$1[REDACTED]")
    .replace(KEY_ASSIGNMENT_REGEX, "$1[REDACTED]")
    .replace(GEMINI_KEY_REGEX, "[REDACTED_API_KEY]")
    .replace(BEARER_TOKEN_REGEX, "Bearer [REDACTED_TOKEN]")
    .replace(MULTI_NEWLINE_REGEX, "\n")
    .trim();
}

function extractSafeMessage(input: unknown): string {
  if (input === null || input === undefined) {
    return "";
  }

  if (typeof input === "string") {
    return input;
  }

  if (input instanceof Error) {
    const name = input.name ? input.name.trim() : "Error";
    const message = input.message ? input.message.trim() : "";
    if (message.length === 0) {
      return name;
    }
    if (name === "Error" || message.startsWith(`${name}:`)) {
      return message;
    }
    return `${name}: ${message}`;
  }

  if (typeof input === "object") {
    const maybeMessage = (input as { message?: unknown }).message;
    if (typeof maybeMessage === "string" && maybeMessage.trim().length > 0) {
      return maybeMessage;
    }
    try {
      return JSON.stringify(input);
    } catch {
      return String(input);
    }
  }

  return String(input);
}
