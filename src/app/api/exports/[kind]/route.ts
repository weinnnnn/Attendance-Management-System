import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'
import { sanitizeCell } from '@/lib/import'

const ROUTES = ['participants', 'attendance', 'evaluations', 'volunteers'] as const
type Route = (typeof ROUTES)[number]

function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  const esc = (v: string | number | null) => {
    const s = sanitizeCell(String(v ?? ''))
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n')
}

/** Report exports (CSV / XLSX). RLS scopes every query to permitted events. */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ kind: string }> }
) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { kind } = await ctx.params
  if (!ROUTES.includes(kind as Route)) {
    return NextResponse.json({ error: 'Unknown report' }, { status: 404 })
  }
  const url = new URL(request.url)
  const eventId = url.searchParams.get('event_id')
  const format = url.searchParams.get('format') ?? 'csv'
  if (!eventId) return NextResponse.json({ error: 'event_id required' }, { status: 400 })

  const supabase = await createServerSupabase()
  // RLS: non-admin-of-event gets an empty list here
  const { data: event } = await supabase.from('events').select('id, name, code').eq('id', eventId).single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  let headers: string[] = []
  let rows: (string | number | null)[][] = []

  if (kind === 'participants') {
    const { data } = await supabase
      .from('event_registrations')
      .select('registration_number, status, current_state, accumulated_minutes, created_at, participants(full_name, email, phone, organization, course_position)')
      .eq('event_id', eventId)
      .is('deleted_at', null)
      .order('seq')
    headers = ['Registration No.', 'Name', 'Email', 'Phone', 'Organization', 'Course/Position', 'Status', 'State', 'Accumulated Minutes', 'Registered At']
    rows = (data ?? []).map((r) => {
      const p = r.participants as unknown as Record<string, string | null>
      return [r.registration_number, p.full_name, p.email, p.phone, p.organization, p.course_position, r.status, r.current_state, r.accumulated_minutes, r.created_at]
    })
  } else if (kind === 'attendance') {
    const { data } = await supabase
      .from('attendance_sessions')
      .select('session_number, time_in, time_out, duration_minutes, event_registrations(registration_number, participants(full_name))')
      .eq('event_id', eventId)
      .order('time_in')
    headers = ['Registration No.', 'Participant', 'Session', 'Time In', 'Time Out', 'Duration Minutes']
    rows = (data ?? []).map((s) => {
      const r = s.event_registrations as unknown as { registration_number: string; participants: { full_name: string } | null }
      return [r.registration_number, r.participants?.full_name, s.session_number, s.time_in, s.time_out ?? 'OPEN', s.duration_minutes ?? '']
    })
  } else if (kind === 'evaluations') {
    const { data } = await supabase
      .from('attendance_evaluations')
      .select('status, attendance_minutes, expected_minutes, attendance_pct, reason, overridden, event_registrations(registration_number, participants(full_name))')
      .eq('event_id', eventId)
    headers = ['Registration No.', 'Participant', 'Status', 'Attendance Minutes', 'Expected Minutes', 'Percent', 'Overridden', 'Reason']
    rows = (data ?? []).map((e) => {
      const r = e.event_registrations as unknown as { registration_number: string; participants: { full_name: string } | null }
      return [r.registration_number, r.participants?.full_name, e.status, e.attendance_minutes, e.expected_minutes, e.attendance_pct, e.overridden ? 'yes' : 'no', e.reason]
    })
  } else {
    const { data } = await supabase
      .from('attendance_logs')
      .select('scan_type, source, sync_status, volunteers(label), devices(device_uuid)')
      .eq('event_id', eventId)
    headers = ['Volunteer', 'Device', 'Scan Type', 'Source', 'Sync Status', 'Count']
    const agg = new Map<string, number>()
    for (const l of data ?? []) {
      const v = (l.volunteers as unknown as { label: string } | null)?.label ?? '—'
      const d = (l.devices as unknown as { device_uuid: string } | null)?.device_uuid?.slice(0, 8) ?? '—'
      const key = `${v}|${d}|${l.scan_type}|${l.source}|${l.sync_status}`
      agg.set(key, (agg.get(key) ?? 0) + 1)
    }
    rows = [...agg.entries()].map(([key, count]) => key.split('|').concat(String(count)))
  }

  const stamp = new Date().toISOString().slice(0, 10)
  const base = `${event.code}-${kind}-${stamp}`

  if (format === 'xlsx') {
    const XLSX = await import('xlsx')
    const ws = XLSX.utils.aoa_to_sheet([headers, ...rows.map((r) => r.map((c) => (typeof c === 'string' ? sanitizeCell(c) : c)))])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, kind.slice(0, 31))
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${base}.xlsx"`,
      },
    })
  }

  return new NextResponse(toCsv(headers, rows), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${base}.csv"`,
    },
  })
}
