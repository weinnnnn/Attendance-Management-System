-- ============================================================================
-- 0007 — email_logs: INSERT/UPDATE RLS policies (job-queue creation fix)
-- ============================================================================
-- Production incident: creating an email job failed with
--   'new row violates row-level security policy for table "email_logs"'
--
-- Root cause: RLS is enabled on email_logs but the table had a single SELECT
-- policy (email_logs_admin). With no INSERT policy at all, every insert is
-- denied — and /api/email/send runs with the user's session key (RLS applies),
-- so queueing a job's email_logs rows always failed.
--
-- email_logs has no event_id column; admin rights must be resolved through
-- the parent email_jobs row (same pattern as the existing SELECT policy).
-- The worker (/api/email/process) and provider webhooks use the service role
-- and bypass RLS, so only the user-key path needs these policies.
-- ============================================================================

-- Admins (event or system) may queue email log rows for their event's jobs.
drop policy if exists "email_logs_admin_insert" on public.email_logs;
create policy "email_logs_admin_insert" on public.email_logs
  for insert to authenticated
  with check (
    exists (
      select 1 from email_jobs j
      where j.id = email_logs.job_id
        and (is_system_admin() or is_event_admin(j.event_id))
    )
  );

-- Allow admin-side corrections (e.g. requeue/cancel) with the user key.
drop policy if exists "email_logs_admin_update" on public.email_logs;
create policy "email_logs_admin_update" on public.email_logs
  for update to authenticated
  using (
    exists (
      select 1 from email_jobs j
      where j.id = email_logs.job_id
        and (is_system_admin() or is_event_admin(j.event_id))
    )
  )
  with check (
    exists (
      select 1 from email_jobs j
      where j.id = email_logs.job_id
        and (is_system_admin() or is_event_admin(j.event_id))
    )
  );
