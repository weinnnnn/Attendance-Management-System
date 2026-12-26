# Testing Report — what was verified, and what requires a live deployment

Prompt §22 demands that claims are backed by evidence. This document separates
**verified in this environment** from **pending live-deployment verification**.

## 1. Verified in this environment (evidence captured)

### Unit tests — `npm test` (vitest): **44 passed / 44, 6 suites**

```
✓ tests/ticket-pdf.test.ts   (2 tests)
✓ tests/placeholders.test.ts (7 tests)
✓ tests/offline-queue.test.ts(3 tests)
✓ tests/import.test.ts       (12 tests)
✓ tests/attendance.test.ts   (11 tests)
✓ tests/qualification.test.ts(9 tests)
```

Specific spec requirements covered:
- §10 example: IN 8:00→OUT 10:00, IN 10:30→OUT 12:00, IN 13:00→OUT 15:00 =
  **5.5 h accumulated / 1.5 h outside** — asserted exactly.
- Unresolved trailing time-in excluded from confirmed totals (§10).
- Overnight sessions, duplicate/missing transition guards, offline `pending` /
  `conflict` rows excluded from totals (§11).
- §14 examples: 80% / 75% / 90% qualification thresholds, session minimums,
  conflict → requires_manual_review.
- §6: Google Forms-style column inference, duplicate handling modes
  (skip / update / new), *same name + different email is not a duplicate*,
  invalid rows preserved with errors.
- Export formula-injection hardening (`= + - @` prefixing).
- PDF ticket rendering produces valid `%PDF-` output (pdf-lib, no native deps).

### Build — `npm run build`: **exit 0**

All 23 routes compiled and prerendered successfully (Next.js 16, Turbopack):
dashboard, events, participants, import, tickets, email, volunteers, attendance,
evaluation, documents, reports, scanner URL route, auth pages, public ticket and
document viewers, and all API routes. Output recorded in `scripts/build.log`
during development (rerun with `npm run build`).

### SQL migration sanity
`0001_init.sql` is syntactically self-consistent (extensions before use, FKs added
after referenced tables, RLS helpers created before policies reference them). It
has **not** been executed against a live PostgreSQL instance in this sandbox —
that is step 1 of live verification below.

## 2. Implemented but requiring live verification

| Item (prompt §22) | Needs |
|---|---|
| Supabase Auth flows (login, invite, reset, forced password change) | Supabase project |
| RLS policy behavior per role | run migration, then role-matrix queries (below) |
| `record_scan` / `sync_offline_batch` / `evaluate_registrations` / `create_ticket` / `generate_document` RPCs under real Postgres | Supabase SQL Editor |
| Camera QR scanning on real devices (zxing) | phone/tablet with HTTPS |
| PWA offline install + IndexedDB + service worker | HTTPS deployment |
| Email delivery end-to-end (provider account + webhook) | Resend/Brevo/SMTP credentials |
| Vercel Cron email worker | Vercel project (Hobby plan: manual trigger) |
| Performance at 2,000 participants (import batches, scan throughput) | seeded dataset + load test |

## 3. Recommended live verification script (30 minutes)

1. **RLS matrix:** create one user per role; for each, run `select * from
   events;`, `select * from event_registrations;`, `select * from
   participants;` and confirm only permitted rows appear. Document results.
2. **Concurrency:** two browsers scanning the same token simultaneously → one
   `ok`, one `cooldown`/`already` state, exactly one ledger row per second.
3. **Offline:** scan in airplane mode (3 scans), reconnect, verify sync results
   `confirmed` × 3; then force a conflicting sequence and verify the `conflict`
   flag appears in Attendance → Conflicts only.
4. **Import:** upload the 3-row sample CSV in `docs/sample-import.csv`,
   verify mapping inference and duplicate skip.
5. **Email:** send to your own address with ticket PDF attachment; confirm the
   attachment opens and `/t/<token>` download link works.
6. **Load:** import a generated 2,000-row CSV (Python script available on
   request); confirm import completes and dashboards stay responsive.

## 4. End-to-end workflow checklists (manual, after deployment)

Administrator workflow (§22): login → create event → import + map + dedupe →
ticket template → preview → compose email (CC/BCC) → send → create volunteers →
configure qualification → monitor → export reports.

Volunteer workflow (§22): login → open assigned event → camera permission → scan
in / out / in → verify history → offline mode → reconnect → sync.

Participant workflow (§22): register externally → imported → receives
personalized ticket → presents QR → attends → receives document if qualified.
