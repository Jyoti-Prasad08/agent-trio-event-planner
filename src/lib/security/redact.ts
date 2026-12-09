const GEMINI_KEY_REGEX = /AIza[0-9A-Za-z_-]{8,}/g;
const BEARER_TOKEN_REGEX = /Bearer\s+[a-z0-9._~+/-]+=*/gi;
const QUERY_KEY_REGEX = /([?&](?:api_?key|key)=)([^&\s"'`<>]+)/gi;
const KEY_ASSIGNMENT_REGEX =
  /(\b(?:api_?key|x-goog-api-key|authorization)\s*[=:]\s*)([^\r\n&"',;]+)/gi;
const STACK_LINE_REGEX = /^\s*at\s+/;
const MULTI_NEWLINE_REGEX = /\n{2,}/g;

function extractErrorInstanceMessage(err: Error): string {
  const name = err.name ? err.name.trim() : "Error";
  const message = err.message ? err.message.trim() : "";
  if (message.length === 0) {
    return name;
  }
  return name === "Error" || message.startsWith(`${name}:`) ? message : `${name}: ${message}`;
}

function extractObjectMessage(input: object): string {
  const maybeMessage = (input as { message?: unknown }).message;
  if (typeof maybeMessage === "string" && maybeMessage.trim().length > 0) {
    return maybeMessage;
  }
  try {
    return JSON.stringify(input);
  } catch {
    return "[unserializable object]";
  }
}

function extractSafeMessage(input: unknown): string {
  if (input === null || input === undefined) {
    return "";
  }
  if (typeof input === "string") {
    return input;
  }
  if (input instanceof Error) {
    return extractErrorInstanceMessage(input);
  }
  if (typeof input === "object") {
    return extractObjectMessage(input);
  }
  return typeof input === "number" || typeof input === "boolean"
    ? String(input)
    : "[unknown value]";
}

function stripStackFrames(raw: string): string {
  return raw
    .split(/\r?\n/)
    .filter((line) => !STACK_LINE_REGEX.test(line))
    .join("\n");
}

/**
 * Converts an unknown error or value to a string without leaking stack traces,
 * Gemini API keys, Bearer tokens, or query key parameters.
 */
export function redactSecrets(input: unknown): string {
  const raw = extractSafeMessage(input);
  if (raw.length === 0) {
    return "";
  }

  return stripStackFrames(raw)
    .replace(QUERY_KEY_REGEX, "$1[REDACTED]")
    .replace(KEY_ASSIGNMENT_REGEX, "$1[REDACTED]")
    .replace(GEMINI_KEY_REGEX, "[REDACTED_API_KEY]")
    .replace(BEARER_TOKEN_REGEX, "Bearer [REDACTED_TOKEN]")
    .replace(MULTI_NEWLINE_REGEX, "\n")
    .trim();
}
