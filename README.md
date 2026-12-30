# QRTAMS — Multi-Event QR Ticketing & Attendance Management System

A production-ready web application for organizations that run events: import
registrations, generate personalized tickets with unique QR codes, email them in
bulk, track **repeated time-in / time-out attendance** (online **and offline** via a
PWA scanner), evaluate attendance qualification, and issue post-event documents.

Built for **Next.js 16 (App Router) + TypeScript + Tailwind CSS + Supabase
(PostgreSQL, Auth, Storage)** deployed on **Vercel**.

> Read [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) first for the design rationale,
> then [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for a step-by-step go-live guide
> written for non-DevOps users.

## Feature map

| Area | Where |
|---|---|
| Multi-event management (statuses, duplicate, archive, search) | `/events`, `src/app/(admin)/events/[id]` |
| Event-specific scanning URL (`/registration/<slug>`) | `src/app/registration/[slug]/page.tsx` |
| Google Forms / CSV / XLSX import with dynamic field mapping + duplicate handling | `/events/[id]/import`, `src/lib/import.ts` |
| Centralized participant directory (one global profile, many event registrations) | `participants` / `event_registrations` tables |
| Ticket builder (uploaded background, positioned fields, live preview) | `/events/[id]/tickets` |
| Unique QR tokens (128-bit opaque, revocable, no PII inside the QR) | `qr_tokens`, `create_ticket()` RPC |
| PDF ticket rendering + secure download links | `src/lib/ticket-pdf.ts`, `/t/<download_token>` |
| Email: provider abstraction (Resend / Brevo / SMTP) switched in System settings, bulk queue with retry-failed, per-recipient log, test email | `src/lib/email/provider.ts`, `/api/email/*`, `/settings` |
| Time-in / time-out alternation, atomic via `record_scan()` RPC | `supabase/migrations/0001_init.sql` |
| Offline scanner PWA (IndexedDB queue, sync, conflict flagging) | `src/components/scanner-app.tsx`, `src/lib/offline-queue.ts` |
| Attendance evaluation (configurable %, minutes, sessions) | `/events/[id]/evaluation`, `evaluate_registrations()` RPC |
| Post-event documents (separate from tickets, qualification-gated) | `/events/[id]/documents`, `generate_document()` RPC, `/d/<token>` |
| Reports & exports (CSV/XLSX, formula-injection hardened) | `/events/[id]/reports`, `/api/exports/[kind]` |
| RBAC: super admin / system admin / event admin / volunteer manager / volunteer | RLS policies + `src/lib/rbac.ts` |
| Audit logging | `audit_logs` + triggers |

## Quick start (local)

```bash
npm install
cp .env.example .env.local        # fill in your Supabase project values
npm run dev                       # http://localhost:3000
```

Run the database migrations in your Supabase project (SQL Editor → paste each file
in order; `0001`–`0008` at the time of writing):

1. `supabase/migrations/0001_init.sql` — schema, RLS, RPCs
2. `supabase/migrations/0002_seed.sql` — defaults + a development seed event (optional)
3. `0003`–`0008` — incremental fixes; every file is idempotent where it can be
   and each one's header comment explains the incident it fixes

Create your first user in Supabase Auth, then grant it the super-admin role:

```sql
insert into public.profiles (id, full_name) values ('<auth-user-uuid>', 'Your Name');
insert into public.user_roles (user_id, role) values ('<auth-user-uuid>', 'super_admin');
```

## Tests

```bash
npm test          # vitest — 70 unit tests across 9 suites
npm run build     # verifies the full app compiles and prerenders
```

Covered: attendance session math (spec §10 example verified: 5.5 h total / 1.5 h
away), qualification rules (§14 examples), CSV/Excel import + mapping inference +
duplicate detection, placeholder rendering, offline queue contract, PDF rendering.

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — architecture, database design, security & concurrency decisions
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — GitHub + Supabase + Vercel + email provider, step by step
- [`docs/SECURITY.md`](docs/SECURITY.md) — security review checklist and threat notes
- [`docs/TESTING.md`](docs/TESTING.md) — what was tested in this environment, what still needs a live deployment
- [`docs/ACCESSIBILITY.md`](docs/ACCESSIBILITY.md) — WCAG 2.2 AA measures taken, evaluation status and limits
- [`.env.example`](.env.example) — every environment variable with public/server-only split
