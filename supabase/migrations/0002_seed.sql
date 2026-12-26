-- ============================================================================
-- Migration 0002: seed data (development/testing only)
-- Production deployments should REVIEW before running. No credentials are
-- hardcoded: admin users are created through Supabase Auth dashboard or the
-- invitation flow, then granted a role with the statements at the bottom.
-- ============================================================================

-- Singleton settings (defaults per prompt §21)
insert into public.system_settings (id, org_name, org_email, default_sender_name, email_provider)
values (1, 'Our Organization', 'events@yourdomain.com', 'Events Team', 'resend')
on conflict (id) do nothing;

-- Default global email template
insert into public.email_templates (name, event_id, subject, body_html, body_text)
values (
  'Default ticket delivery', null,
  'Your ticket for {{event_name}}',
  $html$<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto">
  <h2>Hello {{first_name}},</h2>
  <p>You are registered for <strong>{{event_name}}</strong>.</p>
  <ul>
    <li><strong>Date:</strong> {{event_date}}</li>
    <li><strong>Venue:</strong> {{event_venue}}</li>
    <li><strong>Ticket number:</strong> {{ticket_number}}</li>
    <li><strong>Registration number:</strong> {{registration_number}}</li>
  </ul>
  <p>Your personalized ticket is attached. Present the QR code at the venue for time-in and time-out scanning.</p>
  <p>See you there!</p>
  </div>$html$,
  'Hello {{first_name}}, you are registered for {{event_name}} ({{event_date}}, {{event_venue}}). Your ticket is attached. Ticket number: {{ticket_number}}.'
)
on conflict do nothing;

-- ----------------------------------------------------------------------------
-- DEVELOPMENT SEED EVENT (safe to delete in production)
-- ----------------------------------------------------------------------------
insert into public.events
  (id, name, slug, code, description, start_at, end_at, venue, organizer, status, min_attendance_pct)
values (
  '00000000-0000-0000-0000-00000000d001'::uuid,
  'ITSO 2026 (DEV SEED)', 'itso2026-dev', 'ITSO2026',
  'Development seed event — delete before production use.',
  now() + interval '7 days', now() + interval '7 days' + interval '8 hours',
  'Main Auditorium', 'IT Services Office', 'upcoming', 80.00)
on conflict (slug) do nothing;

-- Grant roles (run AFTER creating users in Supabase Auth dashboard):
--   insert into public.profiles (id, full_name) values ('<auth-user-uuid>', 'Name');
--   insert into public.user_roles (user_id, role) values ('<auth-user-uuid>', 'super_admin');
--   -- event admin:
--   insert into public.event_admins (event_id, user_id) values ('<event-uuid>', '<auth-user-uuid>');
