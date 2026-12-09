# AGENTS.md — Non-Negotiable Engineering Rules for The Agent Trio

- **Single Branch & Size Rule:** Work strictly on `main`. Never commit build artifacts, `.next`, `node_modules`, binaries, or images > 100 KB. Keep total repo size well under 10 MB.
- **Complete Files Only:** Never output placeholders, `// TODO`, or `// rest unchanged`. Every file written must compile cleanly.
- **Pure Zero-IO Core:** `src/lib/core/` must NEVER import `react`, `next`, DOM (`window`/`document`/`localStorage`), `fetch`, `node:*`, or `@google/genai`. Date logic must accept an injectable `today: string` (YYYY-MM-DD). Enforced by `npm run check:core`.
- **Single Source of Truth:** All domain types derive from Zod v4 schemas in `src/lib/core/schemas.ts`. Use native `z.toJSONSchema()` for Gemini `responseJsonSchema` (never `zod-to-json-schema`, never `z.union` where Gemini JSON Schema rejects it).
- **No Hardcoded Models or Metrics:** Model names come strictly from `process.env.GEMINI_MODEL` and `process.env.GEMINI_FALLBACK_MODEL`. Never invent or hardcode metrics in docs or UI.
- **Untrusted LLM Invariant:** Deterministic verifier is the sole source of truth. Devil's Advocate LLM findings citing non-existent `itemIds` or `targetStepId` are dropped and counted by the firewall. LLM can add warnings/blocking findings but can NEVER remove or downgrade deterministic violations.
- **Prompt Sync:** System prompts in `src/lib/agents/prompts.ts` must stay strictly aligned with root `PROMPTS.md`.
- **Security Invariants:** `GEMINI_API_KEY` is server-only (never `NEXT_PUBLIC`). Wrap untrusted `notes` in `<USER_NOTES>` tags. Zero `dangerouslySetInnerHTML`. Redact secrets from all error messages.
- **TypeScript Strictness:** Zero `any`, zero `@ts-ignore`, zero unused locals/params, explicit return types on all exported functions.
- **Verification Gate:** At the end of every phase, run the phase verification commands and do not finish until every check exits 0.
- **Token Discipline:** Read only the files explicitly needed for the current phase. Do not modify files belonging to future phases.