-- ============================================================================
-- 0006 — email_logs: real unique constraint for ON CONFLICT compatibility
-- ============================================================================
-- Production incident: queueing an email job failed with
--   "there is no unique or exclusion constraint matching the ON CONFLICT specification"
--
-- Root cause: the app upserted email_logs with on_conflict=(job_id, registration_id),
-- but the table only had an EXPRESSION unique index:
--   create unique index email_logs_job_reg_uniq
--     on public.email_logs (job_id, coalesce(registration_id::text, id::text));
-- Postgres resolves ON CONFLICT (col, col) against plain column-list unique
-- indexes/constraints only — an expression index never matches.
--
-- Repair: add the real constraint the app code asks for. The expression index
-- is kept (it also covers NULL registration_id rows, which plain unique
-- constraints treat as always-distinct).
--
-- The app has additionally been switched to a plain insert (a fresh job's
-- recipients cannot collide), so this constraint is defense in depth rather
-- than a runtime dependency.
-- ============================================================================

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'email_logs_job_registration_key'
      and conrelid = 'public.email_logs'::regclass
  ) then
    alter table public.email_logs
      add constraint email_logs_job_registration_key unique (job_id, registration_id);
  end if;
end $$;

-- keep the duplicate-send guard expression index as well (covers NULLs)
create unique index if not exists email_logs_job_reg_uniq
  on public.email_logs (job_id, coalesce(registration_id::text, id::text));
