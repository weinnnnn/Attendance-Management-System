# QR Ticketing & Attendance Management System (QRTAMS) — Architecture Document

**Version:** 1.0 · **Date:** 2026-12-26 · **Status:** Approved for implementation
**Default timezone:** Asia/Manila · **Capacity target:** 2,000 participants/event, multiple concurrent events

---

## 1. System overview

QRTAMS is a centralized, multi-event platform for ticketing, QR-based attendance
(time-in/time-out, repeatable scans, offline-capable), qualification evaluation, and
post-event document issuance. It is a **server-authoritative** system: the browser
(especially offline scanners) is treated as a *provisional* data capture device, and the
PostgreSQL database is the single source of truth.

```
┌──────────────────────────────────────────────────────────────────────────┐
│                            Vercel (Next.js 15)                            │
│  ┌──────────────┐  ┌──────────────────┐  ┌────────────────────────────┐  │
│  │ Admin App     │  │ Volunteer Scanner │  │ API routes (Node runtime)  │  │
│  │ (RSC + RHF+Z) │  │ PWA + IndexedDB   │  │ /api/scan, /api/scan/sync  │  │
│  └──────┬───────┘  └──────┬───────────┘  │ /api/email/process, ...    │  │
│         │  @supabase/ssr  │              └──────┬─────────────────────┘  │
└─────────┼─────────────────┼─────────────────────┼────────────────────────┘
          ▼                 ▼                     ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                             Supabase (Postgres)                           │
│  Auth · RLS-enforced tables · RPC (record_scan, sync_offline_batch,       │
│  evaluate_registrations) · Storage (templates, backgrounds, imports)      │
│  email_jobs queue (processed by API route worker / cron)                  │
└──────────────────────────────────────────────────────────────────────────┘
          │                                     ▲ webhooks (delivery status)
          ▼                                     │
   Email provider (Resend | Brevo | SMTP) — behind a provider abstraction
```

**Key architectural decisions (and why):**

| Decision | Rationale |
|---|---|
| Server-authoritative attendance via one PostgreSQL RPC | All scan state transitions are serialized in a single transaction with row locking (`SELECT … FOR UPDATE`), eliminating read-then-write races across volunteers/devices. |
| Opaque 128-bit QR tokens, no PII in QR | A leaked QR reveals nothing; the token maps server-side to registration+event and can be revoked without reissuing participant data. |
| RLS on every table, `security definer` helper functions | Volunteers/admins get database-enforced event isolation; a stolen anon key cannot read other events (prompt §4, §17, §20). |
| Email as a **job queue** in Postgres + provider abstraction | Bulk sends (2,000+) are never blocking HTTP requests; provider (Resend/Brevo/SMTP) is swappable via config; idempotency keys prevent duplicate sends. |
| Offline = client queue + server reconciliation, never silent merge | Concurrency limitation in §11 is handled explicitly: offline scans carry `client_tx_id`; server validates order/sequence and flags conflicts for admin review. |
| Template config as JSON (fields positioned over uploaded background) | Avoids executing user HTML/JS; rendering is done by our own renderer, satisfying §8's sanitize requirement. |

---

## 2. Modules and dependencies

| Module | Depends on |
|---|---|
| Auth & RBAC | Supabase Auth, `profiles`, `user_roles`, `event_volunteers` |
| Event management | Auth |
| Participant directory & event registrations | Auth |
| Registration import (CSV/XLSX + mapping + duplicates) | Participants, storage |
| Ticket builder + QR tokens | Events, registrations, storage, `qrcode` |
| Email distribution | Registrations, tickets, provider abstraction, `email_jobs` |
| Attendance (online scan) | QR tokens, `record_scan` RPC |
| Attendance (offline scan + sync) | Attendance online, IndexedDB, `sync_offline_batch` RPC |
| Qualification & evaluation | Attendance calculations |
| Document generation | Qualification, ticket renderer (shared) |
| Reports & exports | All of the above |
| Audit logs | Database triggers on all mutations |

---

## 3. Database relationships (core)

27+ tables per prompt §17. Key relationships:

```
profiles 1─1 auth.users        profiles 1─N user_roles
events 1─N event_admins N─1 profiles
events 1─N event_volunteers N─1 volunteers N─1 profiles
participants (global directory) 1─N event_registrations N─1 events
event_registrations 1─1 tickets 1─1 qr_tokens (unique, revocable)
event_registrations 1─N scan_transactions   (append-only; client_tx_id unique)
event_registrations 1─N attendance_sessions (derived from scan_transactions)
attendance_corrections N─1 scan_transactions (audit; originals never deleted)
registration_imports 1─N registration_import_rows
ticket_templates / document_templates / email_templates  (event-scoped or global)
email_jobs 1─N email_logs
issued_documents N─1 event_registrations
attendance_evaluations 1─1 event_registrations
audit_logs (polymorphic: table_name + row_id)
offline_sync_batches 1─N scan_transactions
devices 1─N scan_transactions
```

**Attendance model:** `scan_transactions` is the append-only ledger (one row per scan:
IN/OUT, volunteer, device, source `online|offline|manual`, sync status
`confirmed|pending|conflict|rejected`). `attendance_sessions` holds derived IN/OUT
pairs and durations, recomputed by `recompute_attendance(registration)` inside the same
transaction as the scan — totals (`attendance_summary` view) therefore only count
*resolved* intervals (a trailing IN without OUT is excluded from confirmed totals, per
prompt §10). Corrections never delete ledger rows; they append new transactions plus an
`attendance_corrections` audit row.

**Concurrency control:** `record_scan` locks the registration row (`FOR UPDATE`),
reads current state, enforces the IN→OUT alternation with a configurable cooldown,
inserts the ledger row with `client_tx_id` (unique index ⇒ idempotency for offline
retries), recomputes sessions, and commits. Two volunteers scanning the same
participant online serialize; the loser gets `ALREADY_TIMED_IN`/`ALREADY_TIMED_OUT`.
Offline-synced transactions are validated against server state: in-sequence →
`confirmed`; out-of-sequence → `conflict` (admin review queue); duplicate `client_tx_id`
→ no-op (returns original result).

---

## 4. Security & concurrency risks (identified) and mitigations

| Risk | Mitigation |
|---|---|
| Volunteer accesses another event's data | RLS: volunteers can only `SELECT` registrations/scan data for events in `event_volunteers` where active; enforced by `security definer` helper `is_event_volunteer(uid, event)`; scanning URL alone grants nothing. |
| Stolen anon key reads participants | All sensitive tables RLS-on; no `service_role` key in browser; server routes use the user's own JWT. |
| QR code reuse / first-scan invalidation | Tokens are per-registration, 128-bit, unique; QR stays valid until revoked; alternation handled by state machine, not token consumption. |
| Race: two simultaneous scans | Row-level locking + unique `client_tx_id` + single RPC. |
| Race: offline device has stale state | Server re-validates at sync; conflicts flagged, never silently accepted (§11). |
| XSS via uploaded templates | Templates are structured JSON (field boxes, colors), not raw HTML; uploaded HTML is parsed into JSON config server-side, scripts stripped; backgrounds are images only (MIME + magic-byte validation, size caps). |
| CSV/formula injection on export | Export cells beginning with `= + - @` are prefixed with `'`. |
| Bulk email blocking / duplicate sends | Queue table + batched worker route + `idempotency_key` unique index + rate limiting per provider. |
| Credential leakage | Secrets only in env vars; `.env.example` documents each; no credentials in code or seed data (dev seed uses an invitation flow, not hardcoded passwords). |
| SQL injection | All queries via supabase-js parameterized client; no string-built SQL. |
| Audit trail gaps | DB triggers write `audit_logs` for DML on sensitive tables; corrections require reason + actor. |

---

## 5. Email provider abstraction

```ts
// src/lib/email/provider.ts
export interface EmailProvider {
  readonly name: 'resend' | 'brevo' | 'smtp';
  send(msg: OutgoingEmail): Promise<ProviderResult>; // returns provider message id
  verifyConfig(): Promise<boolean>;
}
```

- Implementations: `ResendProvider` (REST), `BrevoProvider` (REST), `SmtpProvider`
  (nodemailer). Selected by `EMAIL_PROVIDER` env / `system_settings.email_provider`.
- The worker route (`/api/email/process`, cron-invoked every minute by Vercel cron,
  also manually triggerable) claims jobs with `SELECT … FOR UPDATE SKIP LOCKED`,
  renders placeholders, attaches ticket PDFs (stored in Supabase Storage), calls the
  provider, and records per-recipient `email_logs` (`queued→sent→delivered|failed|bounced`).
  Provider "accepted" ≠ delivered; delivery only updates via webhook
  (`/api/email/webhook/[provider]`).
- Placeholders (`{{participant_name}}`, `{{event_date}}`, …) resolved from
  registration + event data; unresolved placeholders are left visible and logged, not
  silently dropped.

## 6. Offline attendance synchronization

1. Scanner PWA registers a service worker (app shell cache) and opens IndexedDB
   (`qrOfflineDB`): event roster cache (name + token only, minimum data), unsent
   transaction queue with UUID `client_tx_id`, device id (persisted UUID).
2. Offline scan: enqueue locally, show **"PENDING SYNC"** state — never claim global
   verification. If roster is cached, the scan is validated locally against the cached
   token→registration map and last known state (provisional).
3. On reconnect (or manual "Sync now"): POST batches to `/api/scan/sync` → RPC
   `sync_offline_batch`. Server validates each: token/event valid? `client_tx_id` seen?
   transition consistent with authoritative state? Results: `confirmed`, `conflict`
   (flagged for admin review), `rejected` (invalid). Queue updated; UI shows per-item
   outcome; admin sees conflicts under Attendance → Conflicts.
4. Cooldown: scans of the same token within `scan_cooldown_seconds` (default 20,
   configurable per event) are rejected with "recently scanned" — prevents camera
   double-detect, does not invalidate the QR.

---

## 7. Repository layout

```
qr-ticketing-system/
├── src/
│   ├── app/
│   │   ├── (auth)/login, /accept-invite, /reset-password
│   │   ├── (admin)/
│   │   │   ├── dashboard/            overall analytics
│   │   │   ├── events/               list · new · [id]/
│   │   │   │   ├── participants/     registrations, search, status
│   │   │   │   ├── import/           upload → mapping → preview → summary
│   │   │   │   ├── tickets/          template builder + generation
│   │   │   │   ├── email/            composer + bulk send + logs
│   │   │   │   ├── attendance/       live monitor, corrections, conflicts
│   │   │   │   ├── volunteers/       manage scanner accounts
│   │   │   │   ├── evaluation/       qualification config + run
│   │   │   │   ├── documents/        post-event documents
│   │   │   │   ├── reports/          exports (xlsx/csv)
│   │   │   │   └── settings/
│   │   │   ├── scanner/[slug]/       volunteer PWA scanner (mobile-first)
│   │   │   ├── settings/             global (super admin)
│   │   │   └── users/                administrator management
│   │   ├── api/scan/route.ts, api/scan/sync/route.ts,
│   │   ├── api/email/process/route.ts, api/email/webhook/[provider]/route.ts
│   │   └── api/exports/...           CSV/XLSX generation
│   ├── components/ui/                design system (glass, shadcn-style)
│   ├── lib/ supabase clients · attendance math · placeholders · import
│   │        qualification · email providers · rbac · utils
│   └── types/
├── supabase/migrations/0001_init.sql, 0002_seed.sql
├── tests/                            vitest unit tests (core logic)
├── docs/ ARCHITECTURE · DEPLOYMENT · SECURITY · TESTING · ACCESSIBILITY
├── .env.example
└── README.md
```

## 8. Dependencies (deliberately minimal)

| Purpose | Library |
|---|---|
| Framework | next 15, react 19, typescript |
| Styling | tailwindcss v4, tailwind-merge, clsx, lucide-react |
| Data/validation | @supabase/supabase-js, @supabase/ssr, zod, react-hook-form, @hookform/resolvers |
| Files | papaparse (CSV), xlsx (Excel), nanoid |
| QR | qrcode (generation), @zxing/browser (camera scanning, maintained fork) |
| Email | resend, @getbrevo/brevo (optional), nodemailer |
| Tests | vitest |

Not used: heavy PDF server libs — tickets/documents render pixel-accurate HTML from
structured JSON templates (uploaded background preserved as image) and print/export to
PDF via the browser's print engine (`?print=1` route with `@media print` CSS). This
avoids `puppeteer`/canvas binaries on Vercel and keeps the design faithful. Documented
as an explicit trade-off.

## 9. RBAC matrix (enforced in RLS + server helpers)

| Capability | Super Admin | System Admin | Event Admin | Vol. Manager | Volunteer |
|---|---|---|---|---|---|
| Manage admins/users | ✅ | config | — | — | — |
| Manage all events | ✅ | config | assigned | — | — |
| Import participants | ✅ | ✅ | assigned | — | — |
| Tickets & email send | ✅ | ✅ | assigned | — | — |
| Manage volunteers | ✅ | ✅ | assigned | assigned | — |
| Scan / record attendance | ✅ | ✅ | ✅ | ✅ | assigned events only |
| Manual corrections | ✅ | ✅ | ✅ | config | only if permitted |
| Qualification override | ✅ | ✅ | assigned | — | — |
| Documents issuance | ✅ | ✅ | assigned | — | — |
| Global settings / audit | ✅ | — | — | — | — |

Volunteers authenticate with individual credentials; temporary credentials force a
password change on first login; all logins are recorded (login history).

## 10. Implementation phases

Executed in this order (prompt §24): foundation → DB/security → admin modules →
ticketing/email → attendance → offline → evaluation/documents → QA → deployment docs.
Each phase's completion state is reported in `docs/TESTING.md` and the final summary,
with an honest statement of what was verified in this environment vs. what requires a
live Supabase/Vercel account.
