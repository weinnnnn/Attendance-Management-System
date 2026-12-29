-- ============================================================================
-- 0008 — email_jobs: add missing updated_at column (broken touch trigger)
-- ============================================================================
-- Production incident: every UPDATE on email_jobs failed with
--   ERROR: record "new" has no field "updated_at"
--   (PL/pgSQL function touch_updated_at())
--
-- Root cause: 0001_init.sql creates a %I_touch BEFORE UPDATE trigger on
-- email_jobs, but the email_jobs table definition never included an
-- updated_at column (every sibling table has one). CREATE TRIGGER does not
-- validate column existence, so the trigger was created fine — and then
-- broke every subsequent UPDATE at runtime.
--
-- Impact: the email worker could queue and SEND emails (email_logs updates
-- worked), but could never flip a job to processing/completed — jobs were
-- stuck 'pending' in the UI even though their mails had gone out.
--
-- Fix: add the column the trigger expects. Adding a NOT NULL column with a
-- constant default is a metadata-only change in Postgres 11+ (no rewrite).
-- ============================================================================

alter table public.email_jobs
  add column if not exists updated_at timestamptz not null default now();
