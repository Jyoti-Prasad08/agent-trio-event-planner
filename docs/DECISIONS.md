# Architecture & Engineering Decisions

## Phase 0 — Foundation, Pure Core & Security Posture

### 1. Server-Only `GEMINI_API_KEY` vs. Client BYOK
- **Decision:** Keep `GEMINI_API_KEY` strictly server-side (`process.env.GEMINI_API_KEY`, never `NEXT_PUBLIC_*`) and route all Gemini calls through Next.js App Router API routes.
- **Rationale:** Prevents exposing credentials in client bundles or browser storage, enforces uniform rate/budget/security controls on the server, and ensures redaction of secrets before any error reaches the client.

### 2. Single Source of Truth with Zod v4 & Native `z.toJSONSchema()`
- **Decision:** Define every domain schema (`EventInput`, `TaskGraph`, `Plan`, `Violation`, `RoundTrace`, `PlanResult`, etc.) once in `src/lib/core/schemas.ts` using Zod v4, derive all TypeScript types via `z.infer`, and convert schemas for Gemini `responseJsonSchema` using native `z.toJSONSchema()`.
- **Rationale:** Eliminates schema drift between runtime validation, TypeScript types, and structured LLM outputs; avoids third-party `zod-to-json-schema` compatibility issues and Gemini JSON Schema rejections on unsupported constructs like arbitrary `z.union`.

### 3. Injectable `today: string` for Deterministic Date Logic
- **Decision:** Separate format/calendar validity inside `EventInputSchema` from relative past-date checking (`validateEventDateNotPast(eventDate, today)`), requiring an explicit `today` (`YYYY-MM-DD`) parameter.
- **Rationale:** Keeps `src/lib/core/` completely deterministic and independent of the host clock (`new Date()` / `Date.now()`), enabling reproducible unit tests and evaluation runs across time zones and dates.

### 4. Pure Zero-IO Core Enforced by CI (`check:core`)
- **Decision:** Enforce a strict Zero-IO boundary under `src/lib/core/` via `scripts/check-core.mjs` (invoked by `npm run check:core` and `npm run verify`).
- **Rationale:** Guarantees that schemas, deterministic verification, and fallback planning remain pure functions free of React, Next.js, Node built-ins, DOM globals, network calls, or `@google/genai`, allowing sub-millisecond verification in Node, browser, and eval runners alike.

### 5. Strict HTTP Security Headers & Untrusted Input Sanitization
- **Decision:** Apply strict CSP (disallowing `'unsafe-eval'` in production, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'`), `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security`, and `Permissions-Policy` in `next.config.ts`, alongside `sanitizeNotes()` stripping HTML tags and control characters.
- **Rationale:** Mitigates XSS, clickjacking, MIME sniffing, and prompt injection via user-supplied `notes` before data ever reaches an LLM prompt.
