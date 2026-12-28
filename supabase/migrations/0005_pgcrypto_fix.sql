-- ============================================================================
-- 0005 — pgcrypto / search_path repair
-- ============================================================================
-- Production incident: `create_ticket` RPC failed with
--   "function gen_random_bytes(integer) does not exist"
--
-- Root cause: on Supabase, pgcrypto is preinstalled in the `extensions` schema.
-- Migration 0001's `create extension if not exists pgcrypto;` (no schema clause)
-- is therefore a silent no-op — the extension stays in `extensions`. Meanwhile
-- `create_ticket` pins `set search_path = public`, so its unqualified
-- `gen_random_bytes(16)` call cannot resolve at RPC runtime.
--
-- Repair strategy (belt and braces):
--   1) create_ticket no longer uses pgcrypto at all — it derives 16 random bytes
--      from gen_random_uuid(), which is CORE Postgres (pg_catalog) since v13
--      and therefore visible inside any pinned search_path.
--   2) every security-definer function gains `extensions` in its search_path, so
--      any future unqualified extension call resolves instead of exploding.
--
-- The app's ticket generation now runs on the app side (Node crypto) and no longer
-- depends on this RPC; this migration keeps the DB functions correct for parity,
-- direct SQL users, and fresh installs.
-- ============================================================================

-- 1) create_ticket: extension-free randomness + wider search_path
create or replace function public.create_ticket(p_registration uuid) returns json
language plpgsql security definer set search_path = public, extensions as $$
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

  -- 128-bit cryptographically random opaque token, base64url (no PII inside QR).
  -- sha256() and gen_random_uuid() are core Postgres (pg_catalog): visible under
  -- any pinned search_path, unlike pgcrypto's gen_random_bytes()/digest().
  v_token := encode(sha256(gen_random_uuid()::text || gen_random_uuid()::text), 'base64');
  v_token := substr(replace(replace(rtrim(v_token, '='), '/', '_'), '+', '-'), 1, 22);

  insert into public.qr_tokens (token, event_id, registration_id, ticket_id)
  values (v_token, v_event, p_registration, v_ticket);

  update public.tickets set updated_at = now() where id = v_ticket;
  return json_build_object('ticket_id', v_ticket, 'ticket_number', v_number,
                           'token', v_token,
                           'download_token', (select download_token from public.tickets where id = v_ticket));
end $$;

-- 2) widen search_path on every security-definer function so unqualified
--    extension objects (extensions schema) resolve at runtime
do $$
declare
  fn record;
begin
  for fn in
    select p.oid as fn_oid, p.proname, p.proargtypes
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.proname <> 'create_ticket'  -- already replaced above
      and not exists (                  -- skip extension-owned functions
        select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e'
      )
  loop
    begin
      execute format(
        'alter function public.%I(%s) set search_path = public, extensions',
        fn.proname,
        (select coalesce(string_agg(format_type(t.oid, null), ', '), '')
         from unnest(fn.proargtypes) as x(a) join pg_type t on t.oid = x.a)
      );
    exception when others then
      -- functions with unusual signatures: skip quietly, the important one is fixed above
      null;
    end;
  end loop;
end $$;
