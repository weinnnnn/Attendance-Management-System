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

/** Clean string for PDF cell rendering (pdf-lib standard fonts are WinAnsi). */
function pdfSafe(v: string | number | null): string {
  return String(v ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E]/g, '?')
}

/** Simple landscape table PDF via pdf-lib — report exports stay dependency-light. */
async function toPdf(title: string, subtitle: string, headers: string[], rows: (string | number | null)[][]): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold)

  const pageW = 842 // A4 landscape (points)
  const pageH = 595
  const margin = 32
  const fontSize = 8.5
  const headerH = 14
  const rowH = 14

  const tableW = pageW - margin * 2
  // column widths: even split, widened for long-header columns
  const weights = headers.map((h) => Math.min(3, Math.max(0.7, pdfSafe(h).length / 12)))
  const weightSum = weights.reduce((a, b) => a + b, 0)
  const colW = weights.map((w) => Math.max(50, (w / weightSum) * tableW))

  let page = pdf.addPage([pageW, pageH])
  let y = pageH - margin

  // title block
  page.drawText(pdfSafe(title), { x: margin, y, size: 14, font: bold, color: rgb(0.07, 0.24, 0.17) })
  y -= 16
  page.drawText(pdfSafe(subtitle), { x: margin, y, size: 8.5, font, color: rgb(0.4, 0.45, 0.5) })
  y -= 18

  const drawTableHead = () => {
    let x = margin
    page.drawRectangle({ x: margin, y: y - 2, width: tableW, height: headerH, color: rgb(0.93, 0.96, 0.95) })
    headers.forEach((h, i) => {
      const t = pdfSafe(h).slice(0, 24)
      const w = font.widthOfTextAtSize(t, fontSize)
      page.drawText(t, { x: Math.min(x + 3, margin + tableW - w - 3), y: y + 2, size: fontSize, font: bold, color: rgb(0.1, 0.15, 0.2) })
      x += colW[i]
    })
    y -= headerH + 2
  }

  drawTableHead()
  for (const row of rows) {
    if (y < margin + rowH + 14) {
      // footer + new page
      const pages = pdf.getPages()
      const last = pages[pages.length - 1]
      last.drawText('QRTAMS — generated report', { x: margin, y: margin - 10, size: 7, font, color: rgb(0.6, 0.65, 0.7) })
      page = pdf.addPage([pageW, pageH])
      y = pageH - margin
      drawTableHead()
    }
    let x = margin
    row.forEach((cell, i) => {
      const raw = pdfSafe(cell).slice(0, Math.floor(colW[i] / (fontSize * 0.5)))
      page.drawText(raw, { x: x + 3, y, size: fontSize, font, color: rgb(0.15, 0.2, 0.25) })
      x += colW[i]
    })
    y -= rowH
  }
  {
    const pages = pdf.getPages()
    const last = pages[pages.length - 1]
    last.drawText('QRTAMS — generated report', { x: margin, y: margin - 10, size: 7, font, color: rgb(0.6, 0.65, 0.7) })
  }

  return pdf.save()
}

/**
 * Report exports (CSV / XLSX / PDF). RLS scopes every query to permitted events.
 * Filters: from/to (ISO dates) on attendance, participant name search on
 * participants/attendance, qualification status on evaluations.
 */
export async function GET(
  request: NextRequest,
  ctx: { params: Promise<{ kind: string }> }
) {
  const user = await getSessionUser()
  if (!user || ! isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const { kind } = await ctx.params
  if (!ROUTES.includes(kind as Route)) {
    return NextResponse.json({ error: 'Unknown report' }, { status: 404 })
  }
  const url = new URL(request.url)
  const eventId = url.searchParams.get('event_id')
  const format = url.searchParams.get('format') ?? 'csv'
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  const participant = url.searchParams.get('participant')
  const status = url.searchParams.get('status')
  if (!eventId) return NextResponse.json({ error: 'event_id required' }, { status: 400 })

  const supabase = await createServerSupabase()
  // RLS: non-admin-of-event gets an empty list here
  const { data: event } = await supabase.from('events').select('id, name, code').eq('id', eventId).single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  let headers: string[] = []
  let rows: (string | number | null)[][] = []
  let title = ''
  let filtersNote = ''

  if (from) filtersNote += `from ${from} `
  if (to) filtersNote += `to ${to} `
  if (participant) filtersNote += `participant "${participant}" `
  if (status) filtersNote += `status ${status} `

  if (kind === 'participants') {
    let q = supabase
      .from('event_registrations')
      .select('registration_number, status, current_state, accumulated_minutes, created_at, participants(full_name, email, phone, organization, course_position)')
      .eq('event_id', eventId)
      .is('deleted_at', null)
      .order('seq')
    if (participant) q = q.ilike('participants.full_name', `%${participant}%`)
    const { data } = await q
    title = 'Participants'
    headers = ['Registration No.', 'Name', 'Email', 'Phone', 'Organization', 'Course/Position', 'Status', 'State', 'Accumulated Minutes', 'Registered At']
    rows = (data ?? []).map((r) => {
      const p = r.participants as unknown as Record<string, string | null>
      return [r.registration_number, p.full_name, p.email, p.phone, p.organization, p.course_position, r.status, r.current_state, r.accumulated_minutes, r.created_at]
    })
  } else if (kind === 'attendance') {
    let q = supabase
      .from('attendance_sessions')
      .select('session_number, time_in, time_out, duration_minutes, event_registrations(registration_number, participants(full_name))')
      .eq('event_id', eventId)
      .order('time_in')
    if (from) q = q.gte('time_in', new Date(`${from}T00:00:00`).toISOString())
    if (to) q = q.lte('time_in', new Date(`${to}T23:59:59`).toISOString())
    if (participant) q = q.ilike('event_registrations.participants.full_name', `%${participant}%`)
    const { data } = await q
    title = 'Attendance sessions'
    headers = ['Registration No.', 'Participant', 'Session', 'Time In', 'Time Out', 'Duration Minutes']
    rows = (data ?? []).map((s) => {
      const r = s.event_registrations as unknown as { registration_number: string; participants: { full_name: string } | null }
      return [r.registration_number, r.participants?.full_name, s.session_number, s.time_in, s.time_out ?? 'OPEN', s.duration_minutes ?? '']
    })
  } else if (kind === 'evaluations') {
    let q = supabase
      .from('attendance_evaluations')
      .select('status, attendance_minutes, expected_minutes, attendance_pct, reason, overridden, event_registrations(registration_number, participants(full_name))')
      .eq('event_id', eventId)
    if (status) q = q.eq('status', status)
    if (participant) q = q.ilike('event_registrations.participants.full_name', `%${participant}%`)
    const { data } = await q
    title = 'Qualification results'
    headers = ['Registration No.', 'Participant', 'Status', 'Attendance Minutes', 'Expected Minutes', 'Percent', 'Overridden', 'Reason']
    rows = (data ?? []).map((e) => {
      const r = e.event_registrations as unknown as { registration_number: string; participants: { full_name: string } | null }
      return [r.registration_number, r.participants?.full_name, e.status, e.attendance_minutes, e.expected_minutes, e.attendance_pct, e.overridden ? 'yes' : 'no', e.reason]
    })
  } else {
    // ---- volunteers: per-volunteer activity (counts are operational context,
    // not a performance score — the note travels with the report)
    const [{ data: evs }, { data: logs }] = await Promise.all([
      supabase
        .from('event_volunteers')
        .select('volunteers(id, user_id, label, status), can_scan, can_correct, status')
        .eq('event_id', eventId),
      supabase
        .from('attendance_logs')
        .select('volunteer_id, scan_type, sync_status, scanned_at')
        .eq('event_id', eventId),
    ])
    const logList = logs ?? []
    title = 'Volunteer activity'
    headers = ['Volunteer', 'Access Status', 'Scans', 'Time-ins', 'Time-outs', 'Conflicts', 'Last Activity', 'Scan Perm', 'Correct Perm']
    rows = (evs ?? []).flatMap((ev) => {
      // attendance_logs.volunteer_id stores the auth user id, not volunteers.id
      const v = ev.volunteers as unknown as { id: string; user_id: string; label: string; status: string } | null
      if (!v) return []
      const mine = logList.filter((l) => l.volunteer_id === v.user_id)
      const last = mine
        .map((l) => l.scanned_at as string)
        .filter(Boolean)
        .sort()
        .pop()
      return [[
        v.label,
        v.status,
        mine.length,
        mine.filter((l) => l.scan_type === 'time_in').length,
        mine.filter((l) => l.scan_type === 'time_out').length,
        mine.filter((l) => l.sync_status === 'conflict').length,
        last ?? '',
        ev.can_scan ? 'yes' : 'no',
        ev.can_correct ? 'yes' : 'no',
      ] as (string | number | null)[]]
    })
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

  if (format === 'pdf') {
    const bytes = await toPdf(
      `${title} — ${event.name}`,
      `${filtersNote.trim() || 'all records'} · generated ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`,
      headers,
      rows
    )
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="${base}.pdf"`,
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
