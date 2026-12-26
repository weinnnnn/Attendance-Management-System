-- ============================================================================
-- QRTAMS — QR Ticketing & Attendance Management System
-- Migration 0001: schema, indexes, RLS, security-definer helpers, RPCs
-- Target: Supabase PostgreSQL. Execute in Supabase SQL Editor or via CLI.
-- ============================================================================

-- ---------- extensions ----------
create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------- enums ----------
create type public.user_role as enum ('super_admin','system_admin','event_admin','volunteer_manager','volunteer');
create type public.event_status as enum ('draft','upcoming','ongoing','completed','archived');
create type public.registration_status as enum ('active','cancelled','revoked');
create type public.arrival_state as enum ('not_arrived','timed_in','timed_out');
create type public.token_status as enum ('active','revoked');
create type public.scan_type as enum ('time_in','time_out');
create type public.scan_source as enum ('online','offline','manual');
create type public.sync_status as enum ('confirmed','pending','conflict','rejected');
create type public.template_kind as enum ('ticket','document');
create type public.ticket_status as enum ('pending','generated','sent','revoked');
create type public.qualification_status as enum ('qualified','partially_attended','insufficient_attendance','no_attendance','pending_evaluation','requires_manual_review');
create type public.email_provider_kind as enum ('resend','brevo','smtp');
create type public.email_job_status as enum ('pending','processing','completed','failed','cancelled');
create type public.email_status as enum ('pending','queued','sending','sent','delivered','failed','bounced','cancelled');
create type public.import_row_status as enum ('imported','skipped','failed');
create type public.volunteer_status as enum ('invited','active','inactive');
create type public.issued_status as enum ('generated','sent','downloaded');

-- ---------- 1. profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  avatar_url text,
  must_change_password boolean not null default false,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 2. user_roles ----------
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  role public.user_role not null,
  permissions jsonb not null default '{}'::jsonb, -- configurable per system admin
  assigned_by uuid references public.profiles(id),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 3. events ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique, -- validated in app + check below
  code text not null,        -- short code used in registration/ticket numbers
  description text,
  start_at timestamptz,
  end_at timestamptz,
  venue text,
  organizer text,
  logo_url text,
  banner_url text,
  status public.event_status not null default 'draft',
  timezone text not null default 'Asia/Manila',
  min_attendance_pct numeric(5,2) not null default 80.00,
  min_attendance_minutes integer not null default 0,
  required_sessions integer not null default 0, -- 0 = not required
  grace_minutes integer not null default 0,
  scan_cooldown_seconds integer not null default 20,
  registration_open boolean not null default true,
  ticket_template_id uuid, -- fk added after ticket_templates
  document_template_id uuid,
  custom_fields jsonb not null default '[]'::jsonb, -- [{key,label,required}]
  created_by uuid references public.profiles(id),
  deleted_at timestamptz, -- soft delete
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_slug_format check (slug ~ '^[a-z0-9][a-z0-9-]{2,63}$'),
  constraint events_time_order check (end_at is null or start_at is null or end_at > start_at)
);
create index events_status_idx on public.events (status) where deleted_at is null;

-- ---------- 4. event_admins ----------
create table public.event_admins (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  permissions jsonb not null default '{}'::jsonb,
  assigned_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (event_id, user_id)
);

-- ---------- 5. participants (centralized global directory) ----------
create table public.participants (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  email citext,
  phone text,
  organization text,
  department text,
  course_position text,
  custom_attributes jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index participants_email_uniq on public.participants (lower(email::text)) where email is not null and deleted_at is null;
create index participants_name_idx on public.participants using gin (to_tsvector('simple', full_name));

-- ---------- 6. event_registrations ----------
create table public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  participant_id uuid not null references public.participants(id) on delete restrict,
  registration_number text not null unique,
  seq integer not null,
  status public.registration_status not null default 'active',
  custom_data jsonb not null default '{}'::jsonb, -- event-specific fields (never overwrites global profile)
  current_state public.arrival_state not null default 'not_arrived',
  accumulated_minutes integer not null default 0, -- confirmed only
  first_time_in timestamptz,
  final_time_out timestamptz,
  notes text,
  created_by uuid references public.profiles(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, participant_id)
);
create index event_registrations_event_idx on public.event_registrations (event_id) where deleted_at is null;
create index event_registrations_participant_idx on public.event_registrations (participant_id);

-- ---------- 7. participant_custom_fields (per-event field definitions) ----------
create table public.participant_custom_fields (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  key text not null,
  label text not null,
  required boolean not null default false,
  created_at timestamptz not null default now(),
  unique (event_id, key)
);

-- ---------- 8/9. registration imports ----------
create table public.registration_imports (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  filename text not null,
  storage_path text,
  imported_by uuid references public.profiles(id),
  total_rows integer not null default 0,
  imported_rows integer not null default 0,
  skipped_rows integer not null default 0,
  failed_rows integer not null default 0,
  duplicate_action text not null default 'skip' check (duplicate_action in ('skip','update','new')),
  mapping jsonb not null default '{}'::jsonb,
  error_report jsonb,
  created_at timestamptz not null default now()
);

create table public.registration_import_rows (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.registration_imports(id) on delete cascade,
  row_number integer not null,
  raw jsonb not null default '{}'::jsonb,
  status public.import_row_status not null,
  participant_id uuid references public.participants(id),
  registration_id uuid references public.event_registrations(id),
  errors jsonb,
  created_at timestamptz not null default now()
);
create index import_rows_import_idx on public.registration_import_rows (import_id);

-- ---------- 10. ticket/document templates ----------
create table public.templates (
  id uuid primary key default gen_random_uuid(),
  kind public.template_kind not null default 'ticket',
  name text not null,
  event_id uuid references public.events(id) on delete cascade, -- null = global template
  background_url text,
  background_mime text,
  width_px integer not null default 1000,
  height_px integer not null default 400,
  fields jsonb not null default '[]'::jsonb,
  -- fields: [{id,type:'text'|'qr',placeholder,x,y,w,h,font_size,font_family,color,align,bold}]
  created_by uuid references public.profiles(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 11. tickets ----------
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  ticket_number text not null unique,
  template_id uuid references public.templates(id),
  status public.ticket_status not null default 'pending',
  download_token uuid not null unique default gen_random_uuid(), -- secure download link
  generated_at timestamptz,
  sent_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tickets_registration_idx on public.tickets (registration_id);

-- ---------- 12. qr_tokens ----------
create table public.qr_tokens (
  id uuid primary key default gen_random_uuid(),
  token text not null unique, -- 128-bit cryptographically random, base64url, no PII
  event_id uuid not null references public.events(id) on delete cascade,
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  ticket_id uuid references public.tickets(id) on delete set null,
  status public.token_status not null default 'active',
  scans_count integer not null default 0,
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index qr_tokens_registration_idx on public.qr_tokens (registration_id);

alter table public.events
  add constraint events_ticket_template_fk foreign key (ticket_template_id) references public.templates(id),
  add constraint events_document_template_fk foreign key (document_template_id) references public.templates(id);

-- ---------- 13a. devices (moved up: referenced by attendance_logs & offline_sync_batches) ----------
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  device_uuid uuid not null unique, -- client-generated persistent UUID
  name text,
  user_id uuid references public.profiles(id),
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

-- ---------- 13. attendance_sessions (derived, complete in/out pairs) ----------
create table public.attendance_sessions (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  session_number integer not null,
  time_in timestamptz not null,
  time_out timestamptz, -- null = open/unresolved (excluded from confirmed totals)
  duration_minutes integer, -- null when open
  created_at timestamptz not null default now(),
  unique (registration_id, session_number)
);
create index attendance_sessions_event_idx on public.attendance_sessions (event_id);

-- ---------- 14. attendance_logs (append-only scan ledger) ----------
create table public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  participant_id uuid not null references public.participants(id),
  scan_type public.scan_type not null,
  scanned_at timestamptz not null default now(),
  recorded_at timestamptz not null default now(),
  volunteer_id uuid references public.profiles(id),
  device_id uuid references public.devices(id),
  source public.scan_source not null default 'online',
  client_tx_id uuid not null, -- unique: idempotency for offline retries
  sync_status public.sync_status not null default 'confirmed',
  sync_batch_id uuid, -- fk added after offline_sync_batches
  conflict_reason text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create unique index attendance_logs_client_tx_uniq on public.attendance_logs (client_tx_id);
create index attendance_logs_reg_time_idx on public.attendance_logs (registration_id, scanned_at);
create index attendance_logs_event_idx on public.attendance_logs (event_id, scanned_at);
create index attendance_logs_sync_idx on public.attendance_logs (sync_status) where sync_status <> 'confirmed';

-- ---------- 15. attendance_corrections (audit; originals never deleted) ----------
create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  original_log_id uuid references public.attendance_logs(id),
  correction_type text not null check (correction_type in ('void_scan','change_type','change_time','add_scan')),
  previous_value jsonb,
  corrected_value jsonb not null,
  reason text not null,
  corrected_by uuid not null references public.profiles(id),
  resulting_log_id uuid references public.attendance_logs(id),
  created_at timestamptz not null default now()
);

-- ---------- 16. volunteers ----------
create table public.volunteers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  label text not null, -- e.g. "Volunteer 01"
  phone text,
  status public.volunteer_status not null default 'invited',
  invited_by uuid references public.profiles(id),
  invited_at timestamptz not null default now(),
  activated_at timestamptz,
  deactivated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index volunteers_user_uniq on public.volunteers (user_id);

-- ---------- 17. event_volunteers ----------
create table public.event_volunteers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  volunteer_id uuid not null references public.volunteers(id) on delete cascade,
  can_scan boolean not null default true,
  can_correct boolean not null default false,
  can_view_history boolean not null default true,
  status public.volunteer_status not null default 'active',
  assigned_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (event_id, volunteer_id)
);
create index event_volunteers_volunteer_idx on public.event_volunteers (volunteer_id);

-- ---------- 19. offline_sync_batches ----------
create table public.offline_sync_batches (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices(id),
  volunteer_id uuid references public.profiles(id),
  event_id uuid not null references public.events(id) on delete cascade,
  tx_count integer not null default 0,
  confirmed_count integer not null default 0,
  conflict_count integer not null default 0,
  rejected_count integer not null default 0,
  synced_at timestamptz not null default now()
);
alter table public.attendance_logs
  add constraint attendance_logs_batch_fk foreign key (sync_batch_id) references public.offline_sync_batches(id);

-- ---------- 20. email_templates ----------
create table public.email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  event_id uuid references public.events(id) on delete cascade, -- null = global
  subject text not null,
  body_html text not null,
  body_text text,
  created_by uuid references public.profiles(id),
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 21. email_jobs (bulk sending queue) ----------
create table public.email_jobs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid references public.events(id) on delete cascade,
  job_type text not null default 'ticket' check (job_type in ('ticket','document','custom')),
  provider public.email_provider_kind not null default 'resend',
  status public.email_job_status not null default 'pending',
  from_name text not null,
  from_address text not null,
  reply_to text,
  cc text,
  bcc text,
  subject text not null,
  body_html text not null,
  body_text text,
  attachment_kind text check (attachment_kind in ('ticket_pdf','ticket_link','none')),
  total_recipients integer not null default 0,
  processed integer not null default 0,
  failed integer not null default 0,
  idempotency_key text unique,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index email_jobs_status_idx on public.email_jobs (status) where status in ('pending','processing');

-- ---------- 22. email_logs (per-recipient status) ----------
create table public.email_logs (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.email_jobs(id) on delete cascade,
  registration_id uuid references public.event_registrations(id) on delete set null,
  to_email text not null,
  cc text,
  bcc text,
  status public.email_status not null default 'queued',
  attempts integer not null default 0,
  provider_message_id text,
  error_message text,
  sent_at timestamptz,
  delivered_at timestamptz,
  bounced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index email_logs_job_idx on public.email_logs (job_id);
create unique index email_logs_job_reg_uniq on public.email_logs (job_id, coalesce(registration_id::text, id::text)); -- duplicate-send protection

-- ---------- 23/24. issued_documents (post-event documents) ----------
create table public.issued_documents (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null references public.event_registrations(id) on delete cascade,
  template_id uuid references public.templates(id),
  document_number text not null unique,
  verification_code text not null unique default encode(gen_random_bytes(16),'hex'),
  status public.issued_status not null default 'generated',
  download_token uuid not null unique default gen_random_uuid(),
  qualification_status public.qualification_status,
  generated_by uuid references public.profiles(id),
  generated_at timestamptz not null default now(),
  sent_at timestamptz,
  downloaded_at timestamptz
);
create index issued_documents_registration_idx on public.issued_documents (registration_id);

-- ---------- 25. attendance_evaluations ----------
create table public.attendance_evaluations (
  id uuid primary key default gen_random_uuid(),
  registration_id uuid not null unique references public.event_registrations(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  status public.qualification_status not null default 'pending_evaluation',
  attendance_minutes integer not null default 0,
  expected_minutes integer not null default 0,
  attendance_pct numeric(5,2) not null default 0,
  reason text,
  evaluated_at timestamptz,
  overridden boolean not null default false,
  override_reason text,
  overridden_by uuid references public.profiles(id),
  overridden_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index attendance_evaluations_event_idx on public.attendance_evaluations (event_id);

-- ---------- 26. audit_logs ----------
create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  action text not null, -- insert | update | delete | revoke | login | ...
  table_name text not null,
  row_id uuid,
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_table_row_idx on public.audit_logs (table_name, row_id);
create index audit_logs_actor_idx on public.audit_logs (actor_id, created_at);

-- ---------- 27. system_settings (singleton) ----------
create table public.system_settings (
  id integer primary key default 1 check (id = 1),
  org_name text not null default 'Our Organization',
  org_logo_url text,
  org_email text,
  default_sender_name text,
  email_provider public.email_provider_kind not null default 'resend',
  timezone text not null default 'Asia/Manila',
  currency text not null default 'PHP',
  date_format text not null default 'DD MMM YYYY',
  language text not null default 'en',
  retention_days integer not null default 730,
  document_module_label text not null default 'Document',
  data jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

-- ---------- login history ----------
create table public.login_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  email text,
  success boolean not null default true,
  ip text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index login_history_user_idx on public.login_history (user_id, created_at);

-- ============================================================================
-- updated_at trigger
-- ============================================================================
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles','user_roles','events','participants','event_registrations',
    'templates','tickets','volunteers','email_templates','email_jobs','email_logs',
    'attendance_evaluations','system_settings']
  loop
    execute format('create trigger %I_touch before update on public.%I for each row execute function public.touch_updated_at()', t, t);
  end loop;
end $$;

-- ============================================================================
-- SECURITY-DEFINER HELPER FUNCTIONS (used by RLS; avoid recursive policies)
-- ============================================================================
create or replace function public.get_my_role() returns public.user_role
language sql stable security definer set search_path = public as
$$ select role from public.user_roles where user_id = auth.uid() and is_active limit 1 $$;

create or replace function public.is_super_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select role = 'super_admin' from public.user_roles where user_id = auth.uid() and is_active limit 1), false) $$;

create or replace function public.is_system_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select role in ('super_admin','system_admin') from public.user_roles where user_id = auth.uid() and is_active limit 1), false) $$;

create or replace function public.is_event_admin(p_event uuid) returns boolean
language sql stable security definer set search_path = public as
$$
select public.is_system_admin()
    or exists (select 1 from public.event_admins ea where ea.event_id = p_event and ea.user_id = auth.uid())
$$;

create or replace function public.is_event_volunteer(p_event uuid) returns boolean
language sql stable security definer set search_path = public as
$$
select exists (
  select 1 from public.event_volunteers ev
  join public.volunteers v on v.id = ev.volunteer_id
  where ev.event_id = p_event and v.user_id = auth.uid()
    and v.status = 'active' and ev.status = 'active'
)
$$;

create or replace function public.has_event_access(p_event uuid) returns boolean
language sql stable security definer set search_path = public as
$$
select public.is_event_admin(p_event) or public.is_event_volunteer(p_event)
$$;

-- ============================================================================
-- Enable RLS everywhere
-- ============================================================================
do $$
declare t text;
begin
  foreach t in array array['profiles','user_roles','events','event_admins','participants',
    'event_registrations','participant_custom_fields','registration_imports','registration_import_rows',
    'templates','tickets','qr_tokens','attendance_sessions','attendance_logs','attendance_corrections',
    'volunteers','event_volunteers','devices','offline_sync_batches','email_templates','email_jobs',
    'email_logs','issued_documents','attendance_evaluations','audit_logs','system_settings','login_history']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------- profiles ----------
create policy profiles_self_select on public.profiles for select using (id = auth.uid() or public.is_system_admin());
create policy profiles_self_update on public.profiles for update using (id = auth.uid() or public.is_super_admin());
create policy profiles_admin_insert on public.profiles for insert with check (public.is_super_admin());

-- ---------- user_roles ----------
create policy roles_admin_all on public.user_roles for all using (public.is_super_admin());
create policy roles_self_read on public.user_roles for select using (user_id = auth.uid());

-- ---------- events ----------
create policy events_read_member on public.events for select
  using (deleted_at is null and public.has_event_access(id));
create policy events_admin_all on public.events for all
  using (public.is_system_admin()) with check (public.is_system_admin());
create policy events_event_admin_update on public.events for update
  using (public.is_event_admin(id)) with check (public.is_event_admin(id));

-- ---------- event_admins ----------
create policy event_admins_admin_all on public.event_admins for all using (public.is_system_admin());
create policy event_admins_event_admin_read on public.event_admins for select
  using (public.is_event_admin(event_id) or user_id = auth.uid());

-- ---------- participants (global directory; restricted) ----------
create policy participants_staff_read on public.participants for select
  using (
    public.is_system_admin()
    or exists (select 1 from public.event_admins ea where ea.user_id = auth.uid())
    or public.get_my_role() in ('volunteer_manager')
  );
create policy participants_admin_write on public.participants for all
  using (public.is_system_admin()) with check (public.is_system_admin());
create policy participants_event_admin_insert on public.participants for insert
  with check (exists (select 1 from public.event_admins ea where ea.user_id = auth.uid()));
create policy participants_event_admin_update on public.participants for update
  using (exists (select 1 from public.event_admins ea where ea.user_id = auth.uid()))
  with check (exists (select 1 from public.event_admins ea where ea.user_id = auth.uid()));

-- event registrations readable by that event's volunteers and admins
create policy registrations_member_read on public.event_registrations for select
  using (deleted_at is null and public.has_event_access(event_id));
create policy registrations_admin_write on public.event_registrations for all
  using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));

-- ---------- participant_custom_fields ----------
create policy custom_fields_member on public.participant_custom_fields for all
  using (public.has_event_access(event_id)) with check (public.is_event_admin(event_id));

-- ---------- imports ----------
create policy imports_admin on public.registration_imports for all
  using (public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));
create policy import_rows_admin on public.registration_import_rows for all
  using (exists (select 1 from public.registration_imports ri where ri.id = import_id and public.is_event_admin(ri.event_id)))
  with check (exists (select 1 from public.registration_imports ri where ri.id = import_id and public.is_event_admin(ri.event_id)));

-- ---------- templates ----------
create policy templates_read on public.templates for select
  using (deleted_at is null and (event_id is null or public.has_event_access(event_id) or public.is_system_admin()));
create policy templates_write on public.templates for all
  using (public.is_system_admin() or (event_id is not null and public.is_event_admin(event_id)))
  with check (public.is_system_admin() or (event_id is not null and public.is_event_admin(event_id)));

-- ---------- tickets ----------
create policy tickets_read on public.tickets for select using (public.is_system_admin() or exists (
  select 1 from public.event_registrations r where r.id = registration_id and public.has_event_access(r.event_id)));
create policy tickets_write on public.tickets for all using (public.is_system_admin() or exists (
  select 1 from public.event_registrations r where r.id = registration_id and public.is_event_admin(r.event_id)))
  with check (public.is_system_admin() or exists (
  select 1 from public.event_registrations r where r.id = registration_id and public.is_event_admin(r.event_id)));

-- ---------- qr_tokens ----------
create policy qr_tokens_read on public.qr_tokens for select
  using (public.has_event_access(event_id));
create policy qr_tokens_admin_write on public.qr_tokens for all
  using (public.is_system_admin() or public.is_event_admin(event_id))
  with check (public.is_system_admin() or public.is_event_admin(event_id));

-- ---------- attendance ----------
create policy sessions_read on public.attendance_sessions for select using (public.has_event_access(event_id));
create policy sessions_write on public.attendance_sessions for all using (false); -- written only via security-definer RPCs
create policy logs_read on public.attendance_logs for select using (public.has_event_access(event_id));
create policy logs_insert_authorized on public.attendance_logs for insert with check (
  public.has_event_access(event_id));
create policy logs_update_no on public.attendance_logs for update using (false); -- RPC only
create policy logs_delete_no on public.attendance_logs for delete using (false); -- never delete history
create policy corrections_read on public.attendance_corrections for select using (public.has_event_access(registration_id));
create policy corrections_write on public.attendance_corrections for insert with check (
  corrected_by = auth.uid() and public.is_event_admin(registration_id));

-- ---------- volunteers ----------
create policy volunteers_read on public.volunteers for select using (
  public.is_system_admin() or user_id = auth.uid()
  or exists (select 1 from public.event_volunteers ev join public.event_admins ea on ea.event_id = ev.event_id
             where ev.volunteer_id = volunteers.id and ea.user_id = auth.uid()));
create policy volunteers_admin_all on public.volunteers for all using (public.is_system_admin());
create policy volunteers_event_admin_insert on public.volunteers for insert with check (
  exists (select 1 from public.event_volunteers ev join public.event_admins ea on ea.event_id = ev.event_id
          where ev.volunteer_id = volunteers.id and ea.user_id = auth.uid()));
create policy volunteers_event_admin_update on public.volunteers for update using (
  exists (select 1 from public.event_volunteers ev join public.event_admins ea on ea.event_id = ev.event_id
          where ev.volunteer_id = volunteers.id and ea.user_id = auth.uid()))
  with check (
  exists (select 1 from public.event_volunteers ev join public.event_admins ea on ea.event_id = ev.event_id
          where ev.volunteer_id = volunteers.id and ea.user_id = auth.uid()));

-- ---------- event_volunteers ----------
create policy event_volunteers_read on public.event_volunteers for select using (
  public.has_event_access(event_id) or exists (
    select 1 from public.volunteers v where v.id = volunteer_id and v.user_id = auth.uid()));
create policy event_volunteers_admin_all on public.event_volunteers for all using (
  public.is_system_admin() or public.is_event_admin(event_id))
  with check (public.is_system_admin() or public.is_event_admin(event_id));

-- ---------- devices ----------
create policy devices_owner_or_admin on public.devices for select using (
  user_id = auth.uid() or public.is_system_admin());
create policy devices_insert_any_auth on public.devices for insert with check (auth.uid() = user_id or user_id is null);

-- ---------- offline_sync_batches ----------
create policy sync_batches_member on public.offline_sync_batches for select using (public.has_event_access(event_id));

-- ---------- email ----------
create policy email_templates_read on public.email_templates for select using (
  deleted_at is null and (public.is_system_admin() or public.is_event_admin(event_id) or event_id is null));
create policy email_templates_write on public.email_templates for all using (
  public.is_system_admin() or (event_id is not null and public.is_event_admin(event_id)))
  with check (public.is_system_admin() or (event_id is not null and public.is_event_admin(event_id)));
create policy email_jobs_admin on public.email_jobs for all using (
  public.is_system_admin() or public.is_event_admin(event_id))
  with check (public.is_system_admin() or public.is_event_admin(event_id));
create policy email_logs_admin on public.email_logs for select using (
  exists (select 1 from public.email_jobs j where j.id = job_id and (public.is_system_admin() or public.is_event_admin(j.event_id))));
-- email_logs inserts/updates happen via service-role worker only

-- ---------- issued_documents ----------
create policy docs_read on public.issued_documents for select using (
  public.is_system_admin() or exists (
    select 1 from public.event_registrations r where r.id = registration_id and public.has_event_access(r.event_id)));
create policy docs_write on public.issued_documents for all using (
  public.is_system_admin() or exists (
    select 1 from public.event_registrations r where r.id = registration_id and public.is_event_admin(r.event_id)))
  with check (public.is_system_admin() or exists (
    select 1 from public.event_registrations r where r.id = registration_id and public.is_event_admin(r.event_id)));

-- ---------- evaluations ----------
create policy eval_read on public.attendance_evaluations for select using (public.has_event_access(event_id));
create policy eval_write on public.attendance_evaluations for all using (
  public.is_event_admin(event_id)) with check (public.is_event_admin(event_id));

-- ---------- audit_logs (insert only via triggers; read super admin) ----------
create policy audit_read on public.audit_logs for select using (public.is_super_admin());

-- ---------- system_settings ----------
create policy settings_read on public.system_settings for select using (auth.uid() is not null);
create policy settings_write on public.system_settings for update using (public.is_super_admin());

-- ---------- login_history ----------
create policy login_history_insert_own on public.login_history for insert with check (user_id = auth.uid() or public.is_system_admin());
create policy login_history_read on public.login_history for select using (
  user_id = auth.uid() or public.is_system_admin()
  or exists (select 1 from public.event_volunteers ev join public.volunteers v on v.id = ev.volunteer_id
             where v.user_id = login_history.user_id and public.is_event_admin(ev.event_id)));

-- ============================================================================
-- AUDIT TRIGGERS
-- ============================================================================
create or replace function public.audit_row_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_new jsonb; v_id uuid;
begin
  if tg_op = 'DELETE' then v_old := to_jsonb(old); v_id := (to_jsonb(old)->>'id')::uuid;
  elsif tg_op = 'INSERT' then v_new := to_jsonb(new); v_id := (to_jsonb(new)->>'id')::uuid;
  else v_old := to_jsonb(old); v_new := to_jsonb(new); v_id := (to_jsonb(new)->>'id')::uuid;
  end if;
  insert into public.audit_logs (actor_id, action, table_name, row_id, old_data, new_data)
  values (auth.uid(), lower(tg_op), tg_table_name, v_id, v_old, v_new);
  return coalesce(new, old);
end $$;

do $$
declare t text;
begin
  foreach t in array array['events','participants','event_registrations','qr_tokens','tickets',
    'attendance_corrections','issued_documents','templates','email_jobs','user_roles','volunteers']
  loop
    execute format('create trigger %I_audit after insert or update or delete on public.%I for each row execute function public.audit_row_change()', t, t);
  end loop;
end $$;

-- ============================================================================
-- APPLY_ATTENDANCE_CORRECTION — audited manual fix; originals never deleted
-- ============================================================================
create or replace function public.apply_attendance_correction(
  p_registration uuid,
  p_correction_type text,     -- add_scan | void_scan | change_type | change_time
  p_original_log_id uuid,     -- required for void/change
  p_scan_type public.scan_type, -- for add/change
  p_scanned_at timestamptz,   -- for add/change
  p_reason text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_reg public.event_registrations;
  v_log public.attendance_logs;
  v_correction uuid;
  v_new uuid;
begin
  select * into v_reg from public.event_registrations where id = p_registration and deleted_at is null;
  if not found then raise exception 'Registration not found'; end if;
  if not public.is_event_admin(v_reg.event_id) then
    raise exception 'Not authorized to correct attendance for this event';
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'A correction reason is required';
  end if;

  if p_correction_type in ('void_scan','change_type','change_time') then
    if p_original_log_id is null then raise exception 'Original scan required'; end if;
    select * into v_log from public.attendance_logs where id = p_original_log_id;
    if not found then raise exception 'Original scan not found'; end if;
  end if;

  -- audit row first
  insert into public.attendance_corrections
    (registration_id, original_log_id, correction_type, previous_value, corrected_value, reason, corrected_by)
  values (
    p_registration, p_original_log_id, p_correction_type,
    case when v_log is not null then to_jsonb(v_log) else null end,
    jsonb_build_object('scan_type', p_scan_type, 'scanned_at', p_scanned_at),
    trim(p_reason), auth.uid())
  returning id into v_correction;

  if p_correction_type = 'add_scan' then
    insert into public.attendance_logs
      (registration_id, event_id, participant_id, scan_type, scanned_at, volunteer_id, source,
       client_tx_id, sync_status, metadata)
    values
      (p_registration, v_reg.event_id, v_reg.participant_id,
       coalesce(p_scan_type, 'time_in'), coalesce(p_scanned_at, now()), auth.uid(), 'manual',
       gen_random_uuid(), 'confirmed', jsonb_build_object('correction_id', v_correction))
    returning id into v_new;

  elsif p_correction_type = 'void_scan' then
    -- void = a rejected marker row; the original is preserved untouched
    insert into public.attendance_logs
      (registration_id, event_id, participant_id, scan_type, scanned_at, volunteer_id, source,
       client_tx_id, sync_status, metadata)
    values
      (p_registration, v_reg.event_id, v_reg.participant_id, v_log.scan_type, v_log.scanned_at,
       auth.uid(), 'manual', gen_random_uuid(), 'rejected',
       jsonb_build_object('void_of', v_log.id, 'correction_id', v_correction))
    returning id into v_new;

  else -- change_type / change_time: original marked rejected (not deleted), corrected row added
    update public.attendance_logs
      set sync_status = 'rejected', conflict_reason = 'Corrected by audit ' || v_correction::text
      where id = v_log.id;
    insert into public.attendance_logs
      (registration_id, event_id, participant_id, scan_type, scanned_at, volunteer_id, device_id,
       source, client_tx_id, sync_status, metadata)
    values
      (p_registration, v_reg.event_id, v_reg.participant_id,
       coalesce(p_scan_type, v_log.scan_type), coalesce(p_scanned_at, v_log.scanned_at),
       auth.uid(), v_log.device_id, 'manual', gen_random_uuid(), 'confirmed',
       jsonb_build_object('correction_id', v_correction, 'replaces', v_log.id))
    returning id into v_new;
  end if;

  update public.attendance_corrections set resulting_log_id = v_new where id = v_correction;
  perform public.recompute_attendance(p_registration);
  return v_correction;
end $$;

-- ============================================================================
-- GENERATE_DOCUMENT — post-event document (distinct from admission ticket)
-- ============================================================================
create or replace function public.generate_document(
  p_registration uuid,
  p_template uuid default null,
  p_force boolean default false
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_reg public.event_registrations;
  v_eval public.attendance_evaluations;
  v_number text;
  v_seq integer;
  v_id uuid;
  v_event uuid;
begin
  select * into v_reg from public.event_registrations where id = p_registration and deleted_at is null;
  if not found then raise exception 'Registration not found'; end if;
  v_event := v_reg.event_id;
  if not public.is_event_admin(v_event) then raise exception 'Not authorized for this event'; end if;

  -- qualification gate: only qualified participants, unless explicitly overridden
  select * into v_eval from public.attendance_evaluations where registration_id = p_registration;
  if v_eval is null then raise exception 'Run attendance evaluation first'; end if;
  if v_eval.status <> 'qualified' and not p_force then
    raise exception 'Participant qualification is % — pass force=true to override', v_eval.status;
  end if;

  perform pg_advisory_xact_lock(hashtext('doc:' || v_event::text));
  select coalesce(count(*),0)+1 into v_seq from public.issued_documents d
    join public.event_registrations r on r.id = d.registration_id where r.event_id = v_event;
  select 'DOC-' || code || '-' || lpad(v_seq::text, 5, '0') into v_number from public.events where id = v_event;

  insert into public.issued_documents
    (registration_id, template_id, document_number, qualification_status, generated_by)
  values (p_registration, p_template, v_number, v_eval.status, auth.uid())
  returning id into v_id;

  return json_build_object('id', v_id, 'document_number', v_number,
    'verification_code', (select verification_code from public.issued_documents where id = v_id),
    'download_token', (select download_token from public.issued_documents where id = v_id));
end $$;

-- ============================================================================
-- CREATE_REGISTRATION — generates registration numbers safely, enforces auth
-- ============================================================================
create or replace function public.create_registration(
  p_event uuid,
  p_participant uuid,
  p_custom jsonb default '{}'::jsonb
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_number text;
  v_seq integer;
begin
  if not public.is_event_admin(p_event) then
    raise exception 'Not authorized to create registrations for this event';
  end if;

  perform pg_advisory_xact_lock(hashtext('reg:' || p_event::text));
  select coalesce(max(seq),0)+1 into v_seq from public.event_registrations where event_id = p_event;
  select 'REG-' || code || '-' || lpad(v_seq::text, 5, '0') into v_number
    from public.events where id = p_event;

  insert into public.event_registrations (event_id, participant_id, registration_number, seq, custom_data, created_by)
  values (p_event, p_participant, v_number, v_seq, p_custom, auth.uid())
  on conflict (event_id, participant_id) do nothing
  returning id into v_id;

  if v_id is null then
    -- already registered: return existing registration id
    select id into v_id from public.event_registrations
      where event_id = p_event and participant_id = p_participant;
  end if;
  return v_id;
end $$;

-- ============================================================================
-- CREATE_TICKET — one ticket + one unique 128-bit QR token per registration
-- ============================================================================
create or replace function public.create_ticket(p_registration uuid) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_reg public.event_registrations;
  v_event uuid;
  v_ticket uuid;
  v_number text;
  v_seq integer;
  v_token text;
  v_result json;
begin
  select * into v_reg from public.event_registrations where id = p_registration;
  if not found then raise exception 'Registration not found'; end if;
  v_event := v_reg.event_id;
  if not public.is_event_admin(v_event) then
    raise exception 'Not authorized for this event';
  end if;

  -- reuse existing active ticket+token if present (idempotent regeneration)
  if exists (select 1 from public.tickets t where t.registration_id = p_registration and t.status <> 'revoked') then
    select json_build_object('ticket_id', t.id, 'ticket_number', t.ticket_number,
                             'token', q.token, 'download_token', t.download_token)
    into v_result
    from public.tickets t join public.qr_tokens q on q.ticket_id = t.id
    where t.registration_id = p_registration and t.status <> 'revoked' limit 1;
    return v_result;
  end if;

  perform pg_advisory_xact_lock(hashtext('tk:' || v_event::text));
  select coalesce(count(*),0)+1 into v_seq from public.tickets t
    join public.event_registrations r on r.id = t.registration_id where r.event_id = v_event;
  select 'TK-' || code || '-' || lpad(v_seq::text, 5, '0') into v_number from public.events where id = v_event;

  insert into public.tickets (registration_id, ticket_number, status, generated_at)
  values (p_registration, v_number, 'generated', now())
  returning id into v_ticket;

  -- 128-bit cryptographically random opaque token, base64url (no PII inside QR)
  v_token := encode(gen_random_bytes(16), 'base64');
  v_token := replace(replace(rtrim(v_token, '='), '/', '_'), '+', '-');

  insert into public.qr_tokens (token, event_id, registration_id, ticket_id)
  values (v_token, v_event, p_registration, v_ticket);

  update public.tickets set updated_at = now() where id = v_ticket;
  return json_build_object('ticket_id', v_ticket, 'ticket_number', v_number,
                           'token', v_token,
                           'download_token', (select download_token from public.tickets where id = v_ticket));
end $$;

-- revoke a QR token (ticket rejected at scan time afterwards)
create or replace function public.revoke_qr_token(p_registration uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_event uuid;
begin
  select event_id into v_event from public.event_registrations where id = p_registration;
  if not public.is_event_admin(v_event) then
    raise exception 'Not authorized for this event';
  end if;
  update public.qr_tokens
    set status = 'revoked', revoked_at = now(), revoked_by = auth.uid()
    where registration_id = p_registration and status = 'active';
  update public.tickets set status = 'revoked', revoked_at = now()
    where registration_id = p_registration and status <> 'revoked';
  return true;
end $$;

-- ============================================================================
-- NUMBER GENERATORS (event-scoped sequential numbers)
-- ============================================================================
create or replace function public.next_registration_number(p_event uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v_seq integer; v_id uuid;
begin
  select code, id into v_code, v_id from public.events where id = p_event;
  perform pg_advisory_xact_lock(hashtext('reg:' || v_id::text));
  select coalesce(max(seq),0)+1 into v_seq from public.event_registrations where event_id = p_event;
  return 'REG-' || v_code || '-' || lpad(v_seq::text, 5, '0');
end $$;

create or replace function public.next_ticket_number(p_event uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v_seq integer;
begin
  select e.code into v_code from public.events e
  join public.event_registrations r on r.event_id = e.id where r.id = p_event;
  perform pg_advisory_xact_lock(hashtext('tk:' || p_event::text));
  select coalesce(count(*),0)+1 into v_seq from public.tickets t
  join public.event_registrations r on r.id = t.registration_id where r.event_id = p_event;
  return 'TK-' || v_code || '-' || lpad(v_seq::text, 5, '0');
end $$;

create or replace function public.next_document_number(p_event uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text; v_seq integer;
begin
  select e.code into v_code from public.events e
  join public.event_registrations r on r.event_id = e.id where r.id = p_event;
  perform pg_advisory_xact_lock(hashtext('doc:' || p_event::text));
  select coalesce(count(*),0)+1 into v_seq from public.issued_documents d
  join public.event_registrations r on r.id = d.registration_id where r.event_id = p_event;
  return 'DOC-' || v_code || '-' || lpad(v_seq::text, 5, '0');
end $$;

-- ============================================================================
-- ATTENDANCE RECOMPUTE (derived sessions + summary; confirmed rows only)
-- ============================================================================
create or replace function public.recompute_attendance(p_registration uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_event uuid;
  v_state public.arrival_state := 'not_arrived';
  v_first timestamptz; v_final timestamptz;
  v_total integer := 0; v_session integer := 0;
  v_in timestamptz; v_open_in timestamptz;
  r record;
begin
  select event_id into v_event from public.event_registrations where id = p_registration;

  delete from public.attendance_sessions where registration_id = p_registration;

  for r in
    select scan_type, scanned_at from public.attendance_logs
    where registration_id = p_registration and sync_status = 'confirmed'
    order by scanned_at asc, recorded_at asc
  loop
    if r.scan_type = 'time_in' then
      if v_open_in is null then
        v_open_in := r.scanned_at;
        v_session := v_session + 1;
        insert into public.attendance_sessions (registration_id, event_id, session_number, time_in, time_out, duration_minutes)
        values (p_registration, v_event, v_session, v_open_in, null, null);
      end if;
    else -- time_out
      if v_open_in is not null then
        update public.attendance_sessions
          set time_out = r.scanned_at,
              duration_minutes = greatest(0, floor(extract(epoch from (r.scanned_at - v_open_in)) / 60)::int)
          where registration_id = p_registration and session_number = v_session;
        v_total := v_total + greatest(0, floor(extract(epoch from (r.scanned_at - v_open_in)) / 60)::int);
        if v_first is null then v_first := v_open_in; end if;
        v_final := r.scanned_at;
        v_open_in := null;
        v_state := 'timed_out';
      end if;
    end if;
  end loop;

  if v_open_in is not null then
    v_state := 'timed_in';
    if v_first is null then v_first := v_open_in; end if;
  end if;

  update public.event_registrations
    set current_state = v_state,
        accumulated_minutes = v_total,
        first_time_in = v_first,
        final_time_out = v_final,
        updated_at = now()
    where id = p_registration;
end $$;

-- ============================================================================
-- RECORD_SCAN — authoritative, atomic, idempotent scan entry point
-- ============================================================================
create or replace function public.record_scan(
  p_token text,
  p_event uuid,
  p_device_uuid uuid default null,
  p_source text default 'online',
  p_client_tx_id uuid default null,
  p_scan_type public.scan_type default null, -- client claim (offline only)
  p_scanned_at timestamptz default null
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_reg public.event_registrations;
  v_tok public.qr_tokens;
  v_part public.participants;
  v_device uuid;
  v_type public.scan_type;
  v_now timestamptz := coalesce(p_scanned_at, now());
  v_cooldown integer;
  v_log_id uuid;
  v_existing public.attendance_logs;
  v_src public.scan_source := coalesce(p_source::public.scan_source, 'online');
  v_is_offline boolean := (v_src = 'offline');
  v_conflict boolean := false;
  v_conflict_reason text := null;
  v_total integer;
begin
  -- 1. authorization
  if v_uid is null then
    return json_build_object('status','invalid_qr','message','Not authenticated');
  end if;
  if not public.has_event_access(p_event) then
    return json_build_object('status','forbidden','message','You are not authorized for this event');
  end if;

  -- 2. device registration (for offline/device tracking)
  if p_device_uuid is not null then
    insert into public.devices (device_uuid, user_id) values (p_device_uuid, v_uid)
    on conflict (device_uuid) do update set last_seen = now(), user_id = coalesce(public.devices.user_id, excluded.user_id)
    returning id into v_device;
  end if;

  -- 3. idempotency: same client_tx_id already processed?
  if p_client_tx_id is not null then
    select * into v_existing from public.attendance_logs where client_tx_id = p_client_tx_id;
    if found then
      return json_build_object(
        'status', case when v_existing.sync_status = 'rejected' then 'rejected' else 'duplicate' end,
        'message', 'Transaction already processed',
        'scan_type', v_existing.scan_type, 'sync_status', v_existing.sync_status,
        'conflict', v_existing.sync_status = 'conflict');
    end if;
  end if;

  -- 4. token lookup
  select * into v_tok from public.qr_tokens where token = p_token;
  if not found then
    return json_build_object('status','invalid_qr','message','Invalid QR code');
  end if;
  if v_tok.status = 'revoked' then
    return json_build_object('status','revoked','message','Ticket has been revoked');
  end if;
  if v_tok.event_id <> p_event then
    return json_build_object('status','wrong_event','message','Ticket belongs to a different event');
  end if;

  -- 5. lock registration row (serialize concurrent scans)
  select * into v_reg from public.event_registrations
    where id = v_tok.registration_id and deleted_at is null for update;
  if not found then
    return json_build_object('status','registration_not_found','message','Registration not found');
  end if;
  if v_reg.status <> 'active' then
    return json_build_object('status','revoked','message','Registration is ' || v_reg.status::text);
  end if;

  select * into v_part from public.participants where id = v_reg.participant_id;

  -- 6. cooldown (online only; prevents accidental double-scan by camera)
  if not v_is_offline then
    select scan_cooldown_seconds into v_cooldown from public.events where id = p_event;
    if exists (
      select 1 from public.attendance_logs
      where registration_id = v_reg.id and scanned_at > v_now - make_interval(secs => v_cooldown)
        and sync_status <> 'rejected'
    ) then
      return json_build_object('status','cooldown','message','Recently scanned — please wait');
    end if;
  end if;

  -- 7. authoritative next transition
  select case when current_state = 'timed_in' then 'time_out'::public.scan_type else 'time_in'::public.scan_type end
    into v_type from public.event_registrations where id = v_reg.id;

  -- offline: conflict if device's claimed type disagrees with authoritative sequence
  if v_is_offline and p_scan_type is not null and p_scan_type <> v_type then
    v_conflict := true;
    v_conflict_reason := format('Device recorded %s but server sequence expects %s', p_scan_type, v_type);
  end if;

  -- 8. insert ledger row (append-only)
  insert into public.attendance_logs
    (registration_id, event_id, participant_id, scan_type, scanned_at, volunteer_id, device_id,
     source, client_tx_id, sync_status, conflict_reason)
  values
    (v_reg.id, p_event, v_reg.participant_id, v_type, v_now, v_uid, v_device,
     v_src, coalesce(p_client_tx_id, gen_random_uuid()),
     case when v_conflict then 'conflict' else 'confirmed' end, v_conflict_reason)
  returning id into v_log_id;

  update public.qr_tokens set scans_count = scans_count + 1 where id = v_tok.id;

  -- 9. recompute derived sessions + summary (confirmed rows only; conflicts excluded)
  perform public.recompute_attendance(v_reg.id);
  select accumulated_minutes into v_total from public.event_registrations where id = v_reg.id;

  return json_build_object(
    'status', case when v_conflict then 'conflict' else 'ok' end,
    'scan_type', v_type,
    'sync_status', case when v_conflict then 'conflict' else 'confirmed' end,
    'participant_name', v_part.full_name,
    'registration_number', v_reg.registration_number,
    'scanned_at', v_now,
    'accumulated_minutes', v_total,
    'current_state', (select current_state::text from public.event_registrations where id = v_reg.id),
    'log_id', v_log_id);
end $$;

-- ============================================================================
-- SYNC_OFFLINE_BATCH — reconcile queued offline transactions
-- ============================================================================
create or replace function public.sync_offline_batch(
  p_event uuid,
  p_device_uuid uuid,
  p_items jsonb -- [{client_tx_id, token, scan_type, scanned_at}]
) returns json
language plpgsql security definer set search_path = public as $$
declare
  v_batch uuid;
  v_device uuid;
  v_item jsonb;
  v_result json;
  v_confirmed int := 0; v_conflict int := 0; v_rejected int := 0;
  v_results jsonb := '[]'::jsonb;
  v_uid uuid := auth.uid();
begin
  if not public.has_event_access(p_event) then
    return json_build_object('status','forbidden');
  end if;

  insert into public.devices (device_uuid, user_id) values (p_device_uuid, v_uid)
  on conflict (device_uuid) do update set last_seen = now()
  returning id into v_device;

  insert into public.offline_sync_batches (device_id, volunteer_id, event_id, tx_count)
  values (v_device, v_uid, p_event, jsonb_array_length(p_items))
  returning id into v_batch;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_result := public.record_scan(
      v_item->>'token', p_event, p_device_uuid, 'offline',
      (v_item->>'client_tx_id')::uuid,
      (v_item->>'scan_type')::public.scan_type,
      (v_item->>'scanned_at')::timestamptz);

    if v_result->>'status' = 'ok' then v_confirmed := v_confirmed + 1;
    elsif v_result->>'status' = 'conflict' then v_conflict := v_conflict + 1;
    elsif v_result->>'status' = 'duplicate' then v_confirmed := v_confirmed + 1; -- idempotent retry
    else v_rejected := v_rejected + 1;
    end if;

    v_results := v_results || jsonb_build_object(
      'client_tx_id', v_item->>'client_tx_id',
      'status', v_result->>'status',
      'scan_type', v_result->>'scan_type',
      'participant_name', v_result->>'participant_name',
      'message', v_result->>'message');
  end loop;

  update public.offline_sync_batches
    set confirmed_count = v_confirmed, conflict_count = v_conflict,
        rejected_count = v_rejected, synced_at = now()
    where id = v_batch;

  update public.attendance_logs
    set sync_batch_id = v_batch
    where client_tx_id in (select (x->>'client_tx_id')::uuid from jsonb_array_elements(p_items) x);

  return json_build_object('status','ok','batch_id',v_batch,
    'confirmed',v_confirmed,'conflict',v_conflict,'rejected',v_rejected,'results',v_results);
end $$;

-- ============================================================================
-- EVALUATE REGISTRATIONS — qualification per event rules
-- ============================================================================
create or replace function public.evaluate_registrations(p_event uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_expected integer;
  v_count integer := 0;
  r record;
  v_pct numeric; v_status public.qualification_status; v_reason text;
begin
  if not public.is_event_admin(p_event) then
    raise exception 'Not authorized to evaluate this event';
  end if;

  -- expected duration = event scheduled duration in minutes (fallback 480)
  select coalesce(greatest(0, floor(extract(epoch from (end_at - start_at)) / 60)::int), 480)
    into v_expected from public.events where id = p_event;

  for r in
    select id, accumulated_minutes from public.event_registrations
    where event_id = p_event and status = 'active' and deleted_at is null
  loop
    v_pct := round(least(100.0, r.accumulated_minutes::numeric * 100.0 / v_expected), 2);

    select
      case
        when r.accumulated_minutes = 0 then 'no_attendance'::public.qualification_status
        when r.accumulated_minutes >= e.min_attendance_minutes
             and r.accumulated_minutes * 100.0 / v_expected >= e.min_attendance_pct
             and (e.required_sessions = 0
                  or (select count(*) from public.attendance_sessions s
                      where s.registration_id = r.id and s.time_out is not null) >= e.required_sessions)
        then 'qualified'::public.qualification_status
        when r.accumulated_minutes * 100.0 / v_expected >= e.min_attendance_pct * 0.5
        then 'partially_attended'::public.qualification_status
        else 'insufficient_attendance'::public.qualification_status
      end,
      case
        when r.accumulated_minutes = 0 then 'No attendance recorded'
        when r.accumulated_minutes >= e.min_attendance_minutes
             and r.accumulated_minutes * 100.0 / v_expected >= e.min_attendance_pct
        then format('Met %s%% requirement (%s of %s expected minutes)', e.min_attendance_pct, r.accumulated_minutes, v_expected)
        else format('Below %s%% requirement (%s of %s expected minutes)', e.min_attendance_pct, r.accumulated_minutes, v_expected)
      end
      into v_status, v_reason
    from public.events e where e.id = p_event;

    insert into public.attendance_evaluations
      (registration_id, event_id, status, attendance_minutes, expected_minutes, attendance_pct, reason, evaluated_at)
    values (r.id, p_event, v_status, r.accumulated_minutes, v_expected, v_pct, v_reason, now())
    on conflict (registration_id) do update set
      status = excluded.status, attendance_minutes = excluded.attendance_minutes,
      expected_minutes = excluded.expected_minutes, attendance_pct = excluded.attendance_pct,
      reason = excluded.reason, evaluated_at = now(),
      -- explicit override preserved
      status = case when attendance_evaluations.overridden then attendance_evaluations.status else excluded.status end,
      reason = case when attendance_evaluations.overridden then attendance_evaluations.reason else excluded.reason end;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- ============================================================================
-- STORAGE BUCKETS + policies (templates / imports / exports)
-- ============================================================================
insert into storage.buckets (id, name, public) values
  ('templates','templates', true),
  ('imports','imports', false)
on conflict (id) do nothing;

create policy templates_public_read on storage.objects for select using (bucket_id = 'templates');
create policy templates_admin_write on storage.objects for insert with check (
  bucket_id = 'templates' and auth.uid() is not null
  and (select public.is_system_admin() or exists (
    select 1 from public.event_admins ea where ea.user_id = auth.uid())));
create policy imports_admin_all on storage.objects for all using (
  bucket_id = 'imports' and (select public.is_system_admin() or exists (
    select 1 from public.event_admins ea where ea.user_id = auth.uid())));

-- ============================================================================
-- VIEWS for dashboards
-- ============================================================================
create or replace view public.attendance_summary as
select
  r.id as registration_id, r.event_id, r.participant_id,
  r.current_state, r.accumulated_minutes,
  (select count(*) from public.attendance_sessions s where s.registration_id = r.id and s.time_out is not null) as completed_sessions,
  (select count(*) from public.attendance_logs l where l.registration_id = r.id and l.sync_status = 'conflict') as conflict_count,
  (select count(*) from public.attendance_logs l where l.registration_id = r.id and l.sync_status = 'conflict') > 0 as has_conflicts
from public.event_registrations r where r.deleted_at is null;

grant usage on schema public to anon, authenticated;
-- RLS is the gatekeeper; default grants remain (Supabase default) and every
-- table has RLS enabled with no permissive-anon policies.
