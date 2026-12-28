import { randomBytes } from 'crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

/**
 * Bulk-generate tickets + unique QR tokens for all active registrations of an event.
 *
 * History: this used to call the `create_ticket` RPC, which broke in production with
 * `function gen_random_bytes(integer) does not exist` — on Supabase, pgcrypto lives in
 * the `extensions` schema, while the RPC pins `search_path = public`, so the unqualified
 * `gen_random_bytes()` call cannot resolve at runtime. The token + numbering logic now
 * runs entirely on the app side (Node crypto core, no DB extensions needed), so it works
 * on any Postgres. The DB function is still repaired by migration 0005 for parity.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { event_id, template_id } = (await request.json()) as { event_id: string; template_id?: string }
  if (!event_id) return NextResponse.json({ error: 'event_id required' }, { status: 400 })

  const supabase = await createServerSupabase()

  // RLS ensures only admins of this event can read its registrations
  const { data: event } = await supabase
    .from('events')
    .select('id, code')
    .eq('id', event_id)
    .is('deleted_at', null)
    .single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  const { data: regs } = await supabase
    .from('event_registrations')
    .select('id')
    .eq('event_id', event_id)
    .eq('status', 'active')
    .is('deleted_at', null)
  if (!regs?.length) return NextResponse.json({ ok: true, generated: 0, skipped: 0, errors: [] })
  const regIds = regs.map((r) => r.id)

  if (template_id) {
    await supabase.from('events').update({ ticket_template_id: template_id }).eq('id', event_id)
  }

  // --- idempotency: skip registrations that already hold a non-revoked ticket
  // (inner join on the registration keeps the filter server-side — a plain
  // `.in(list)` would exceed URL limits on events with 1000+ participants)
  const { data: existingTickets } = await supabase
    .from('tickets')
    .select('registration_id, reg:event_registrations!inner(event_id)')
    .eq('reg.event_id', event_id)
    .neq('status', 'revoked')
  const hasTicket = new Set((existingTickets ?? []).map((t) => t.registration_id))
  const todo = regIds.filter((id) => !hasTicket.has(id))

  // --- sequential numbering base: every ticket ever issued for this event
  // (any registration status, matching what the old RPC counted)
  const { count: seqCount } = await supabase
    .from('tickets')
    .select('reg:event_registrations!inner(event_id)', { count: 'exact', head: true })
    .eq('reg.event_id', event_id)
  let seq = seqCount ?? 0

  let generated = 0
  const errors: string[] = []
  for (const regId of todo) {
    try {
      const created = await createTicketForRegistration(supabase, {
        eventId: event_id,
        eventCode: event.code,
        registrationId: regId,
        seq: ++seq,
      })
      if (created) generated += 1
    } catch (e) {
      errors.push(`${regId}: ${e instanceof Error ? e.message : 'unknown error'}`)
    }
  }

  return NextResponse.json({
    ok: errors.length === 0,
    generated,
    skipped: hasTicket.size,
    errors: errors.slice(0, 10),
  })
}

/** Create one ticket + QR token row pair. Number collisions retry with bumped seq. */
async function createTicketForRegistration(
  supabase: Awaited<ReturnType<typeof createServerSupabase>>,
  { eventId, eventCode, registrationId, seq }: { eventId: string; eventCode: string; registrationId: string; seq: number }
): Promise<boolean> {
  let attempt = 0
  // retry loop: another admin generating concurrently may grab our number first
  for (;;) {
    attempt += 1
    const ticketNumber = `TK-${eventCode}-${String(seq + attempt - 1).padStart(5, '0')}`

    const { data: ticket, error: tErr } = await supabase
      .from('tickets')
      .insert({
        registration_id: registrationId,
        ticket_number: ticketNumber,
        status: 'generated' as const,
        generated_at: new Date().toISOString(),
      })
      .select('id')
      .single()

    if (tErr) {
      const duplicate = tErr.code === '23505' && tErr.message.includes('tickets_ticket_number_key')
      if (duplicate && attempt < 10) continue // bump the sequence number and retry
      throw new Error(tErr.message)
    }

    // 128-bit cryptographically random opaque token, base64url (no PII inside QR).
    // Node core crypto — deliberately not the DB's gen_random_bytes (pgcrypto),
    // which is what broke generation in production.
    const token = randomBytes(16).toString('base64url')

    const { error: qErr } = await supabase.from('qr_tokens').insert({
      token,
      event_id: eventId,
      registration_id: registrationId,
      ticket_id: ticket.id,
    })
    if (qErr) {
      // roll back the orphan ticket so a retry is clean
      await supabase.from('tickets').delete().eq('id', ticket.id)
      throw new Error(qErr.message)
    }
    return true
  }
}

/** Revoke a registration's QR token (security response to leaked tickets). */
export async function DELETE(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { registration_id } = (await request.json()) as { registration_id: string }
  const supabase = await createServerSupabase()

  const { data: reg } = await supabase
    .from('event_registrations')
    .select('event_id')
    .eq('id', registration_id)
    .single()
  if (!reg) return NextResponse.json({ error: 'Registration not found' }, { status: 404 })

  const now = new Date().toISOString()
  const { error: tErr } = await supabase
    .from('tickets')
    .update({ status: 'revoked', revoked_at: now })
    .eq('registration_id', registration_id)
    .neq('status', 'revoked')
  if (tErr) return NextResponse.json({ error: tErr.message }, { status: 400 })

  const { error: qErr } = await supabase
    .from('qr_tokens')
    .update({ status: 'revoked', revoked_at: now, revoked_by: user.id })
    .eq('registration_id', registration_id)
    .eq('status', 'active')
  if (qErr) return NextResponse.json({ error: qErr.message }, { status: 400 })

  return NextResponse.json({ ok: true })
}
