import { type NextRequest, NextResponse } from "next/server";
import { STATIC_SECURITY_HEADERS, buildCspHeader, generateCspNonce } from "./lib/security/headers";

/**
 * Next.js 16 request proxy generating a cryptographic per-request CSP nonce,
 * forwarding x-nonce to Server Components, and enforcing strict zero-unsafe CSP
 * plus COOP/CORP security headers on rendered routes.
 */
export function proxy(request: NextRequest): NextResponse {
  const nonce = generateCspNonce();
  const isProd = process.env.NODE_ENV === "production";
  const cspHeader = buildCspHeader(nonce, isProd);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const response = NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });

  response.headers.set("Content-Security-Policy", cspHeader);
  for (const header of STATIC_SECURITY_HEADERS) {
    response.headers.set(header.key, header.value);
  }

  return response;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
