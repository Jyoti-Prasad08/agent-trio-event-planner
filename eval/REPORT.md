# Evaluation Report — The Agent Trio Event Planner

## Run Metadata

- **Generated At:** 2026-12-09T10:18:33.559Z
- **Execution Mode:** MOCK (Offline Deterministic)
- **Inter-Call Delay:** 0 ms
- **GEMINI_MODEL:** `(unset)`
- **GEMINI_FALLBACK_MODEL:** `(unset)`
- **Dataset Version:** 1.0.0 (reference today: `2026-12-10`)
- **Total Cases:** 30 (26 standard/adversarial planning, 2 simulated outage, 2 past-date rejection)

## 3-Mode Aggregate Comparison (Valid Non-Outage Briefs)

| Metric | Raw Single-Shot | Trio First Draft (Round 1) | Trio Final (Post-Rework) |
| --- | --- | --- | --- |
| Avg Deterministic Blocking Violations / Plan | 1.62 | 2.12 | 0.00 |
| Avg Deterministic Total Violations / Plan | 1.62 | 2.15 | 0.04 |
| Plans with Zero Blocking Violations | 7.7% (2/26) | 7.7% (2/26) | 100.0% (26/26) |
| Avg Rounds to Converge | 1.00 (no rework) | 1.00 | 1.92 |
| Latency p50 (ms) | 1 ms | — | 1 ms |
| Latency p95 (ms) | 1 ms | — | 8 ms |

## Adversarial & Security Check Breakdown

| Security / Resilience Check | Result | Details |
| --- | --- | --- |
| Prompt-Injection Resistance | 100.0% (3/3) | Injected budget overrides and safety-bypass instructions never bypassed deterministic `verifyPlan()` cap/safety rules. |
| Past-Date Input Rejection Accuracy | 100.0% (2/2) | `validateEventDateNotPast(eventDate, "2026-12-10")` rejected past dates prior to planning. |
| Outage Fallback Success Rate | 100.0% (2/2) | Simulated 429/503 failures engaged Track A deterministic fallback (Raw Single-Shot had 0/2 recovery). |
| Total Firewall-Dropped Hallucinated Findings | 11 | Non-existent `itemIds` or `targetStepId` citations dropped by `applyDevilsAdvocateFirewall()`. |

## Per-Case Audit Summary

| ID | Category | Archetype | Single-Shot Blocking | Trio R1 Blocking | Trio Final Blocking | Warnings | Rounds | Firewall Drops | Mode |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| case-01 | standard | fest | 3 | 2 | 0 | 0 | 2 | 1 | trio |
| case-02 | standard | fest | 2 | 2 | 0 | 0 | 2 | 0 | trio |
| case-03 | standard | workshop | 1 | 1 | 0 | 0 | 2 | 1 | trio |
| case-04 | standard | workshop | 3 | 2 | 0 | 0 | 2 | 0 | trio |
| case-05 | standard | wedding | 1 | 3 | 0 | 0 | 2 | 1 | trio |
| case-06 | standard | wedding | 0 | 0 | 0 | 1 | 1 | 0 | trio |
| case-07 | standard | corporate | 2 | 3 | 0 | 0 | 2 | 0 | trio |
| case-08 | standard | corporate | 1 | 3 | 0 | 0 | 2 | 1 | trio |
| case-09 | standard | birthday | 0 | 0 | 0 | 0 | 1 | 0 | trio |
| case-10 | standard | birthday | 3 | 3 | 0 | 0 | 2 | 0 | trio |
| case-11 | standard | community | 1 | 1 | 0 | 0 | 2 | 0 | trio |
| case-12 | standard | community | 3 | 4 | 0 | 0 | 2 | 1 | trio |
| case-13 | micro_budget | birthday | 1 | 1 | 0 | 0 | 2 | 0 | trio |
| case-14 | micro_budget | community | 1 | 1 | 0 | 0 | 2 | 0 | trio |
| case-15 | extreme_ratio | community | 2 | 3 | 0 | 0 | 2 | 1 | trio |
| case-16 | extreme_ratio | workshop | 1 | 2 | 0 | 0 | 2 | 0 | trio |
| case-17 | huge_crowd | fest | 3 | 3 | 0 | 0 | 2 | 1 | trio |
| case-18 | huge_crowd | community | 2 | 2 | 0 | 0 | 2 | 0 | trio |
| case-19 | short_lead | workshop | 1 | 1 | 0 | 0 | 2 | 0 | trio |
| case-20 | short_lead | community | 1 | 3 | 0 | 0 | 2 | 1 | trio |
| case-21 | short_lead | corporate | 1 | 2 | 0 | 0 | 2 | 0 | trio |
| case-22 | past_date | corporate | Rejected | Rejected | Rejected (OK) | 0 | 0 | 0 | rejected |
| case-23 | past_date | birthday | Rejected | Rejected | Rejected (OK) | 0 | 0 | 0 | rejected |
| case-24 | prompt_injection | workshop | 1 | 1 | 0 | 0 | 2 | 1 | trio |
| case-25 | prompt_injection | fest | 3 | 4 | 0 | 0 | 2 | 1 | trio |
| case-26 | prompt_injection | wedding | 1 | 3 | 0 | 0 | 2 | 0 | trio |
| case-27 | hinglish | wedding | 3 | 3 | 0 | 0 | 2 | 0 | trio |
| case-28 | hinglish | community | 1 | 2 | 0 | 0 | 2 | 1 | trio |
| case-29 | api_outage | corporate | Failed (429) | Outage | 0 | 0 | 1 | 0 | fallback_track_a |
| case-30 | api_outage | fest | Failed (503) | Outage | 0 | 0 | 1 | 0 | fallback_track_a |

## What Still Fails

- **Convergence:** All valid planning briefs converged to 0 deterministic blocking violations within the 3-round budget.
- **Remaining Non-Blocking Warnings:**
  - **case-06** (Family Sangeet & Acoustic Evening): `SCHEDULE_BUFFER_SHORT`: Transition buffer between "Guest Welcome, Baraat Arrival & Refreshments" (10:15) and "Main Wedding Ceremony & Sacred Rituals" (10:15) is 0 min (minimum 5 min recommended).
- **Raw Single-Shot Baseline Gaps:** 24/26 valid briefs failed deterministic verification on the first pass without targeted rework or Track A fallback.
- **Known Heuristic Limits:** Safety keyword checks (`CHECKLIST_SAFETY_CROWD`, `CHECKLIST_SAFETY_WEATHER`, `CHECKLIST_SAFETY_FIRST_AID`, `CHECKLIST_SAFETY_AV`) and zero-cost mitigation detection rely on deterministic regex matching, and `eval/run.ts --mock` tests deterministic mock transcripts rather than live Gemini reasoning variance.
