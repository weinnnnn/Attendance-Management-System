import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

/** Bulk-generate tickets + unique QR tokens for all active registrations of an event. */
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
    .select('id')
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

  if (template_id) {
    await supabase.from('events').update({ ticket_template_id: template_id }).eq('id', event_id)
  }

  let generated = 0
  const errors: string[] = []
  for (const reg of regs ?? []) {
    const { data, error } = await supabase.rpc('create_ticket', { p_registration: reg.id })
    if (error) errors.push(`${reg.id}: ${error.message}`)
    else generated += 1
  }

  return NextResponse.json({ ok: true, generated, errors: errors.slice(0, 10) })
}

/** Revoke a registration's QR token (security response to leaked tickets). */
export async function DELETE(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { registration_id } = (await request.json()) as { registration_id: string }
  const supabase = await createServerSupabase()
  const { error } = await supabase.rpc('revoke_qr_token', { p_registration: registration_id })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true })
}
