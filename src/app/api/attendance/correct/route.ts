import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

/**
 * Manual attendance correction. Authorization (admin, or volunteer with
 * can_correct) is checked here; the ledger mutation and audit row are applied
 * atomically by the security-definer RPC `apply_attendance_correction`.
 * Originals are never deleted.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = (await request.json()) as {
    registration_id: string
    original_log_id?: string
    correction_type: 'void_scan' | 'change_type' | 'change_time' | 'add_scan'
    corrected_value: { scan_type?: 'time_in' | 'time_out'; scanned_at?: string }
    reason: string
  }
  if (!body.reason?.trim()) {
    return NextResponse.json({ error: 'A correction reason is required' }, { status: 400 })
  }

  const supabase = await createServerSupabase()

  const { data: reg } = await supabase
    .from('event_registrations')
    .select('id, event_id')
    .eq('id', body.registration_id)
    .single()
  if (!reg) return NextResponse.json({ error: 'Registration not found' }, { status: 404 })

  let authorized = isAdminRole(user.role)
  if (!authorized) {
    const { data: ev } = await supabase
      .from('event_volunteers')
      .select('id, can_correct, volunteers!inner(user_id)')
      .eq('event_id', reg.event_id)
      .eq('volunteers.user_id', user.id)
      .maybeSingle()
    authorized = ev?.can_correct === true
  }
  if (!authorized) return NextResponse.json({ error: 'Not authorized to correct attendance' }, { status: 403 })

  const { data, error } = await supabase.rpc('apply_attendance_correction', {
    p_registration: body.registration_id,
    p_correction_type: body.correction_type,
    p_original_log_id: body.original_log_id ?? null,
    p_scan_type: body.corrected_value.scan_type ?? null,
    p_scanned_at: body.corrected_value.scanned_at
      ? new Date(body.corrected_value.scanned_at).toISOString()
      : null,
    p_reason: body.reason.trim(),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 400 })
  return NextResponse.json({ ok: true, correction_id: data })
}
