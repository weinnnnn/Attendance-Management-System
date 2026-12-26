# Security Review — pre-deployment status

Status: **reviewed at code level in this environment; runtime penetration testing
requires a live deployment.** Honest gaps are listed at the end.

## What is enforced, and where

| Control | Implementation |
|---|---|
| Authentication | Supabase Auth (bcrypt internally), individual accounts, password reset, invite links, forced password change via `profiles.must_change_password` → `/update-password`. No shared volunteer accounts. |
| Authorization | Role from `user_roles` server-side (`src/lib/rbac.ts`) + **RLS on every table**. No client-supplied role is ever trusted. |
| Event isolation for volunteers | `event_volunteers` join check in RLS helpers (`is_event_volunteer`) **and** an explicit server-side check in the scanner page. URL alone grants nothing. |
| Attendance atomicity | `record_scan()` RPC: `SELECT … FOR UPDATE` on the registration row + unique `client_tx_id` index (idempotency) + server-side alternation/cooldown. Concurrent scans serialize; duplicates no-op. |
| QR security | 128-bit `gen_random_bytes` token, base64url, stored server-side, unique per registration, revocable (`revoke_qr_token`); no PII inside QR payloads. |
| XSS | Templates are structured JSON (boxes/colors), rendered by our own renderer — user HTML/JS is never executed. Email bodies are provider-rendered HTML built from admin-authored templates with placeholder substitution only. React escapes all dynamic text in the UI. |
| SQL injection | All data access via supabase-js (parameterized PostgREST); SQL in migrations is static. |
| File upload | Background images limited to PNG/JPEG by MIME check + 8 MB cap; imports parsed client-side, only validated data committed. |
| CSRF | Next.js Server/Route handlers on same-origin with cookie-based Supabase sessions; state-changing routes require an authenticated session or `CRON_SECRET`/`EMAIL_WEBHOOK_SECRET` bearer checks. |
| Secrets | Service-role key, provider keys, cron/webhook secrets only in server env vars; `.env.example` documents each; nothing hardcoded (verified by code review). |
| Rate limiting | Email worker batches 25 recipients per minute-invocation with attempt caps (3) and idempotency keys; scan cooldown configurable per event. |
| Audit | `audit_logs` triggers on events, participants, registrations, QR tokens, tickets, corrections, documents, templates, email jobs, roles, volunteers; login history table; corrections require a reason and keep originals. |
| Export hardening | CSV/XLSX cells sanitized against formula injection (`sanitizeCell`). |
| Retention | `system_settings.retention_days` (default 730) + soft deletion (`deleted_at`) instead of destructive deletes. |

## Threat notes

1. **Offline scans are provisional by design.** The scanner UI labels them
   "Pending synchronization — not yet globally verified", and the server flags
   contradictory offline transitions as `conflict` rather than merging them.
2. **Public ticket/document pages** (`/t/<uuid>`, `/d/<uuid>`) are bearer-capability
   links: unguessable UUIDs, no PII in the URL, revocable with the ticket.
3. **Anon key compromise:** with RLS enabled everywhere, a leaked anon key cannot
   read other events' data without a valid session of a permitted user.

## Known gaps (be honest before go-live)

1. No automated RLS test suite yet — the migration needs a runtime verification
   pass per role after Supabase provisioning (see docs/TESTING.md §3).
2. Rate limiting on `/api/scan` relies on the cooldown RPC; a dedicated
   per-IP limiter (e.g. Upstash) is advisable if scanning abuse becomes a concern.
3. Supabase Auth MFA: supported by Supabase but not yet surfaced in the admin UI
   (prompt §4 marks it *optional*). Enable via Supabase dashboard first.
4. The email worker trusts `CRON_SECRET` bearer auth; Vercel Cron sends this
   header automatically, but direct calls must include it.
