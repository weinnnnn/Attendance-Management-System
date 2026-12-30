-- ============================================================================
-- 0009 — competition-readiness fixes from the pre-demo QA sweep
-- ============================================================================
-- Four independent, additive fixes. Each is safe to re-run (if exists / or
-- replace). Headers explain the symptom each one removes.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. profiles.email — the Users page, Audit trail and Dashboard "recent
--    activity" all select profiles.email, but the column never existed, so
--    PostgREST rejected those queries (PGRST204) and the pages rendered empty.
-- ----------------------------------------------------------------------------
alter table public.profiles add column if not exists email text;

update public.profiles p
   set email = u.email
  from auth.users u
 where u.id = p.id
   and p.email is distinct from u.email;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id,
          coalesce(nullif(new.raw_user_meta_data->>'full_name',''), nullif(new.raw_user_meta_data->>'name',''), split_part(new.email,'@',1)),
          new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

-- keep the email current when it changes in Supabase Auth
drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated after update of email on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- 2. Volunteers could not read participant names: participants_staff_read
--    covers system/event admins and volunteer managers only, so the scanner
--    roster (participants!inner) came back EMPTY for a plain volunteer and
--    offline scans reported "not on this roster". Narrow grant: a volunteer
--    sees only participants registered in an event they are assigned to.
-- ----------------------------------------------------------------------------
drop policy if exists participants_event_volunteer_read on public.participants;
create policy participants_event_volunteer_read on public.participants
  for select to authenticated
  using (
    exists (
      select 1 from public.event_registrations r
      where r.participant_id = participants.id
        and public.is_event_volunteer(r.event_id)
    )
  );

-- ----------------------------------------------------------------------------
-- 3. No direct INSERT into attendance_logs. Every legitimate write goes
--    through the security-definer RPCs (record_scan / corrections), which
--    enforce alternation, cooldown, token and revocation checks. The old
--    policy let any volunteer POST raw time-in/time-out rows straight to the
--    REST API and bypass all of that.
-- ----------------------------------------------------------------------------
drop policy if exists logs_insert_authorized on public.attendance_logs;

-- ----------------------------------------------------------------------------
-- 4. The "Event Admin" role could not do anything: creating an event required
--    a system admin, and nothing ever wrote the event_admins row that the
--    role's access depends on. Event admins can now create events, and the
--    creator is registered as that event's admin automatically.
-- ----------------------------------------------------------------------------
drop policy if exists events_event_admin_insert on public.events;
create policy events_event_admin_insert on public.events
  for insert to authenticated
  with check (public.get_my_role() = 'event_admin' and created_by = auth.uid());

create or replace function public.assign_event_creator() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is not null then
    insert into public.event_admins (event_id, user_id, assigned_by)
    values (new.id, new.created_by, new.created_by)
    on conflict (event_id, user_id) do nothing;
  end if;
  return new;
end $$;

drop trigger if exists events_assign_creator on public.events;
create trigger events_assign_creator after insert on public.events
  for each row execute function public.assign_event_creator();
