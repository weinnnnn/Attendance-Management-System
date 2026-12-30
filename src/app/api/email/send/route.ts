import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'
import { resolveProvider } from '@/lib/email/provider'

/** Create a bulk email job: recipients are queued as email_logs for the worker. */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  const body = (await request.json()) as unknown as {
    event_id: string
    from_name: string
    from_address: string
    reply_to?: string
    subject: string
    body_html: string
    body_text?: string
    cc?: string
    bcc?: string
    attachment_kind: 'ticket_pdf' | 'ticket_link' | 'none'
    /**
     * undefined/omitted = every active registration with a valid ticket.
     * An explicit array = exactly those registrations — an EMPTY array is a
     * 400, never "everyone": the Email page's "only unsent" filter can produce
     * an empty list, and that must not turn into a full resend.
     */
    registration_ids?: string[]
  }

  if (body.registration_ids !== undefined && !Array.isArray(body.registration_ids)) {
    return NextResponse.json({ error: 'registration_ids must be an array' }, { status: 400 })
  }
  if (body.registration_ids !== undefined && body.registration_ids.length === 0) {
    return NextResponse.json({ error: 'No recipients selected — everyone in this list has already received this email.' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  const { data: event } = await supabase
    .from('events')
    .select('id')
    .eq('id', body.event_id)
    .is('deleted_at', null)
    .single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  // The provider follows System Settings (resend/brevo/smtp) — switch it on
  // the Settings page, no code or deploy needed. Fail fast with a clear
  // message if its credentials are missing, instead of queuing a dead job.
  const { data: settings } = await supabase
    .from('system_settings')
    .select('email_provider')
    .maybeSingle()
  const provider = (settings?.email_provider ?? 'resend') as 'resend' | 'brevo' | 'smtp'
  try {
    resolveProvider(provider)
  } catch (e) {
    return NextResponse.json(
      { error: `Email provider "${provider}" is not configured: ${e instanceof Error ? e.message : 'missing credentials'}` },
      { status: 400 }
    )
  }

  // recipients: registrations with a generated, non-revoked ticket
  let query = supabase
    .from('event_registrations')
    .select('id, participants!inner(email, full_name), tickets(id, status)')
    .eq('event_id', body.event_id)
    .eq('status', 'active')
    .is('deleted_at', null)
    .not('participants.email', 'is', null)
  if (body.registration_ids) query = query.in('id', body.registration_ids)

  const { data: regs, error } = await query
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const recipients = (regs ?? []).filter((r) => r.tickets?.some((t: { status: string }) => t.status !== 'revoked'))
  if (!recipients.length) {
    return NextResponse.json({ error: 'No recipients with valid tickets/emails found. Generate tickets first.' }, { status: 400 })
  }
  if (body.registration_ids && recipients.length < body.registration_ids.length) {
    return NextResponse.json(
      { error: 'Some selected registrations are no longer active or have no valid ticket. Refresh and try again.' },
      { status: 400 }
    )
  }

  const idempotencyKey = `job-${body.event_id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const { data: job, error: jobErr } = await supabase
    .from('email_jobs')
    .insert({
      event_id: body.event_id,
      job_type: 'ticket',
      provider,
      from_name: body.from_name,
      from_address: body.from_address,
      reply_to: body.reply_to || null,
      cc: body.cc || null,
      bcc: body.bcc || null,
      subject: body.subject,
      body_html: body.body_html,
      body_text: body.body_text || null,
      attachment_kind: body.attachment_kind,
      total_recipients: recipients.length,
      created_by: user.id,
      idempotency_key: idempotencyKey,
    })
    .select('id')
    .single()
  if (jobErr) return NextResponse.json({ error: jobErr.message }, { status: 500 })

  const logs = recipients.map((r) => ({
    job_id: job.id,
    registration_id: r.id,
    to_email: (r.participants as unknown as { email: string }).email,
    status: 'queued' as const,
  }))
  // insert in batches of 500.
  // Plain insert (not upsert): recipients come from one registrations query, so
  // duplicates within a job are impossible — and an upsert would require a
  // plain unique CONSTRAINT on (job_id, registration_id), which the table
  // historically lacked ("no unique or exclusion constraint matching the ON
  // CONFLICT specification"). Migration 0006 adds the constraint for defense
  // in depth; inserts work with or without it.
  for (let i = 0; i < logs.length; i += 500) {
    const { error: logErr } = await supabase.from('email_logs').insert(logs.slice(i, i + 500))
    if (logErr) return NextResponse.json({ error: logErr.message }, { status: 500 })
  }

  return NextResponse.json({ ok: true, job_id: job.id, queued: logs.length })
}
