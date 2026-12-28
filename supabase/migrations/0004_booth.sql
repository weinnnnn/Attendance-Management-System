-- 0004: photo booth module — booth templates (new kind), public bucket for
-- outputs, and shot records so the gallery survives page reloads.
-- Idempotent: safe to re-run on a database that already has any of these objects.

alter type public.template_kind add value if not exists 'booth';

insert into storage.buckets (id, name, public) values ('booth','booth', true)
on conflict (id) do nothing;

-- storage policies (Postgres has no CREATE POLICY IF NOT EXISTS — guard manually)
do $$ begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects' and policyname = 'booth_public_read') then
    create policy booth_public_read on storage.objects for select using (bucket_id = 'booth');
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'storage' and tablename = 'objects' and policyname = 'booth_admin_write') then
    create policy booth_admin_write on storage.objects for insert with check (
      bucket_id = 'booth' and auth.uid() is not null
      and (select public.is_system_admin() or exists (
        select 1 from public.event_admins ea where ea.user_id = auth.uid())));
  end if;
end $$;

create table if not exists public.booth_shots (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  kind text not null check (kind in ('photo','boomerang')),
  frames integer not null default 1,
  storage_path text not null,
  public_url text not null,
  width_px integer not null default 0,
  height_px integer not null default 0,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

alter table public.booth_shots enable row level security;

do $$ begin
  if not exists (select 1 from pg_policies
                 where schemaname = 'public' and tablename = 'booth_shots' and policyname = 'booth_shots_read') then
    create policy booth_shots_read on public.booth_shots for select using (
      public.is_system_admin() or public.has_event_access(event_id));
  end if;
  if not exists (select 1 from pg_policies
                 where schemaname = 'public' and tablename = 'booth_shots' and policyname = 'booth_shots_write') then
    create policy booth_shots_write on public.booth_shots for all using (
      public.is_system_admin() or public.is_event_admin(event_id))
      with check (public.is_system_admin() or public.is_event_admin(event_id));
  end if;
end $$;
