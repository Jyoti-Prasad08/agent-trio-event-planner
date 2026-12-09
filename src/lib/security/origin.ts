export type OriginValidationResult = { ok: true } | { ok: false; reason: string };

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    const validScheme = parsed.protocol === "http:" || parsed.protocol === "https:";
    return validScheme && parsed.host.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function normalizeNonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed.toLowerCase() : null;
}

function extractTrustedHost(request: Request): string | null {
  const forwardedHost = normalizeNonEmpty(request.headers.get("x-forwarded-host")?.split(",")[0]);
  const hostHeader = normalizeNonEmpty(request.headers.get("host"));
  if (forwardedHost !== null) {
    return forwardedHost;
  }
  if (hostHeader !== null) {
    return hostHeader;
  }
  const requestUrl = parseHttpUrl(request.url);
  return requestUrl ? requestUrl.host.toLowerCase() : null;
}

function matchesAllowedOriginEnv(originUrl: URL): boolean {
  const allowedOriginEnv = process.env.ALLOWED_ORIGIN?.trim();
  if (!allowedOriginEnv) {
    return false;
  }
  const allowedUrl = parseHttpUrl(allowedOriginEnv);
  return allowedUrl !== null && originUrl.origin === allowedUrl.origin;
}

/**
 * Enforces explicit same-origin validation when an Origin header is present.
 * Rejects malformed or cross-origin requests while allowing explicit ALLOWED_ORIGIN matches.
 */
export function validateSameOrigin(request: Request): OriginValidationResult {
  const originHeader = request.headers.get("origin");
  if (originHeader === null) {
    return { ok: true };
  }

  const originUrl = parseHttpUrl(originHeader.trim());
  if (originUrl === null) {
    return { ok: false, reason: "Malformed Origin header." };
  }

  if (matchesAllowedOriginEnv(originUrl)) {
    return { ok: true };
  }

  const trustedHost = extractTrustedHost(request);
  if (trustedHost !== null && originUrl.host.toLowerCase() === trustedHost) {
    return { ok: true };
  }

  return { ok: false, reason: "Cross-origin requests are not allowed." };
}
