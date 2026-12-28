import Link from 'next/link'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { StatCard, Badge, PageHeader } from '@/components/ui/primitives'
import { fmtDateTime, fmtDate } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function EventOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireAdmin()
  const supabase = await createServerSupabase()

  const { data: event } = await supabase.from('events').select('*').eq('id', id).single()
  if (!event) return null

  const [regs, logs, conflicts, evals, emailJobs] = await Promise.all([
    supabase.from('event_registrations').select('id, current_state, status').eq('event_id', id).is('deleted_at', null),
    supabase.from('attendance_logs').select('id, sync_status').eq('event_id', id),
    supabase.from('attendance_logs').select('id', { count: 'exact' }).eq('event_id', id).eq('sync_status', 'conflict'),
    supabase.from('attendance_evaluations').select('status').eq('event_id', id),
    supabase.from('email_jobs').select('id, status, processed, failed').eq('event_id', id),
  ])

  const regList = regs.data ?? []
  const logList = logs.data ?? []
  const timedIn = regList.filter((r) => r.current_state === 'timed_in').length
  const timedOut = regList.filter((r) => r.current_state === 'timed_out').length
  const attended = regList.filter((r) => r.current_state !== 'not_arrived').length
  const qualified = (evals.data ?? []).filter((e) => e.status === 'qualified').length
  const emailsSent = (emailJobs.data ?? []).reduce((a, j) => a + (j.processed - j.failed), 0)
  const emailsFailed = (emailJobs.data ?? []).reduce((a, j) => a + j.failed, 0)

  return (
    <>
      <PageHeader
        title="Event overview"
        description={`${fmtDateTime(event.start_at, event.timezone)} – ${fmtDate(event.end_at, event.timezone)} · ${event.venue ?? ''}`}
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Registered" value={regList.length} />
        <StatCard label="Currently timed in" value={timedIn} tone="success" />
        <StatCard label="Currently timed out" value={timedOut} />
        <StatCard label="Attended at least once" value={attended} />
        <StatCard label="Qualified" value={qualified} tone="success" />
        <StatCard label="Pending sync conflicts" value={conflicts.count ?? 0} tone={(conflicts.count ?? 0) > 0 ? 'warning' : 'default'} hint="Review in Attendance" />
        <StatCard label="Emails sent" value={emailsSent} hint={emailsFailed ? `${emailsFailed} failed` : undefined} />
        <StatCard label="Attendance scans" value={logList.length} />
      </div>

      <section className="mt-8 grid gap-4 lg:grid-cols-2">
        <div className="glass p-5">
          <h2 className="font-semibold">Attendance rules</h2>
          <dl className="mt-3 space-y-1.5 text-sm text-[var(--muted-foreground)]">
            <div>Minimum attendance: <strong className="text-[var(--foreground)]">{event.min_attendance_pct}%</strong></div>
            <div>Minimum duration: <strong className="text-[var(--foreground)]">{event.min_attendance_minutes} minutes</strong></div>
            <div>Required sessions: <strong className="text-[var(--foreground)]">{event.required_sessions || 'not required'}</strong></div>
            <div>Grace period: <strong className="text-[var(--foreground)]">{event.grace_minutes} minutes</strong></div>
            <div>Scan cooldown: <strong className="text-[var(--foreground)]">{event.scan_cooldown_seconds}s</strong></div>
            <div>Timezone: <strong className="text-[var(--foreground)]">{event.timezone}</strong></div>
          </dl>
          <Link href={`/events/${id}/evaluation`} className="mt-4 inline-block text-sm text-[var(--primary)] underline-offset-4 hover:underline">
            Configure & run evaluation →
          </Link>
        </div>

        <div className="glass p-5">
          <h2 className="font-semibold">Quick links</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/import`}>Import registrations (CSV / Excel)</Link></li>
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/tickets`}>Ticket builder & generation</Link></li>
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/booth`}>Photo booth — photos & boomerangs into templates</Link></li>
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/email`}>Compose & send tickets</Link></li>
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/attendance`}>Live attendance monitor</Link></li>
            <li><Link className="text-[var(--primary)] underline-offset-4 hover:underline" href={`/events/${id}/reports`}>Reports & exports</Link></li>
          </ul>
        </div>
      </section>
    </>
  )
}
