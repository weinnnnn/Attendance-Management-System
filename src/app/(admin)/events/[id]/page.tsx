import Link from 'next/link'
import { CalendarDays, CheckCircle2, Circle, Mail, QrCode, ScanLine, Users } from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { StatCard, PageHeader } from '@/components/ui/primitives'
import { CopyButton } from '@/components/copy-button'
import { fmtDateTime, fmtDate } from '@/lib/utils'

export const dynamic = 'force-dynamic'

interface RegRow {
  id: string
  current_state: string
  status: string
  tickets: { count: number }[] | null
}

function ChecklistItem({
  done,
  href,
  icon: Icon,
  title,
  detail,
}: {
  done: boolean
  href: string
  icon: React.ComponentType<{ className?: string }>
  title: string
  detail: string
}) {
  return (
    <li>
      <Link
        href={href}
        className="flex items-start gap-3 rounded-xl p-2.5 transition hover:bg-[rgb(var(--surface)/0.7)]"
      >
        {done ? (
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--success)]" aria-hidden />
        ) : (
          <Circle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--muted-foreground)]" aria-hidden />
        )}
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 font-medium">
            <Icon className={`h-3.5 w-3.5 ${done ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]'}`} aria-hidden />
            <span className={done ? 'text-[var(--foreground)]' : ''}>{title}</span>
          </span>
          <span className="mt-0.5 block text-sm text-[var(--muted-foreground)]">{detail}</span>
        </span>
      </Link>
    </li>
  )
}

export default async function EventOverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  await requireAdmin()
  const supabase = await createServerSupabase()

  const { data: event } = await supabase.from('events').select('*').eq('id', id).single()
  if (!event) return null

  const [regs, logs, conflicts, evals, emailJobs, volunteers] = await Promise.all([
    supabase
      .from('event_registrations')
      .select('id, current_state, status, tickets(count)')
      .eq('event_id', id)
      .is('deleted_at', null),
    supabase.from('attendance_logs').select('id, sync_status').eq('event_id', id),
    supabase.from('attendance_logs').select('id', { count: 'exact' }).eq('event_id', id).eq('sync_status', 'conflict'),
    supabase.from('attendance_evaluations').select('status').eq('event_id', id),
    supabase.from('email_jobs').select('id, status, processed, failed').eq('event_id', id),
    supabase.from('event_volunteers').select('id', { count: 'exact', head: true }).eq('event_id', id).eq('status', 'active'),
  ])

  const regList = (regs.data ?? []) as unknown as RegRow[]
  const logList = logs.data ?? []
  const timedIn = regList.filter((r) => r.current_state === 'timed_in').length
  const timedOut = regList.filter((r) => r.current_state === 'timed_out').length
  const attended = regList.filter((r) => r.current_state !== 'not_arrived').length
  const qualified = (evals.data ?? []).filter((e) => e.status === 'qualified').length
  const emailsSent = (emailJobs.data ?? []).reduce((a, j) => a + (j.processed - j.failed), 0)
  const emailsFailed = (emailJobs.data ?? []).reduce((a, j) => a + j.failed, 0)
  const ticketCount = regList.reduce((a, r) => a + (r.tickets?.[0]?.count ?? 0), 0)
  const volunteerCount = volunteers.count ?? 0

  const scannerUrl = `/registration/${event.slug}`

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
          <h2 className="font-semibold">Event readiness</h2>
          <p className="mb-2 text-xs text-[var(--muted-foreground)]">
            Complete each step so event day runs itself — click a step to jump to it.
          </p>
          <ul className="divide-y divide-[rgb(var(--border)/0.5)]">
            <ChecklistItem
              done={regList.length > 0}
              href={`/events/${id}/import`}
              icon={Users}
              title="Participants added"
              detail={regList.length > 0 ? `${regList.length} registered` : 'Import a CSV/Excel or add participants manually'}
            />
            <ChecklistItem
              done={ticketCount > 0}
              href={`/events/${id}/tickets`}
              icon={QrCode}
              title="Tickets generated"
              detail={ticketCount > 0 ? `${ticketCount} tickets with unique QR codes` : 'Design the template, then generate tickets'}
            />
            <ChecklistItem
              done={emailsSent > 0}
              href={`/events/${id}/email`}
              icon={Mail}
              title="Tickets emailed"
              detail={emailsSent > 0 ? `${emailsSent} emails sent${emailsFailed ? `, ${emailsFailed} failed` : ''}` : 'Send tickets to participants with one click'}
            />
            <ChecklistItem
              done={volunteerCount > 0}
              href={`/events/${id}/volunteers`}
              icon={ScanLine}
              title="Scanners assigned"
              detail={volunteerCount > 0 ? `${volunteerCount} active volunteers` : 'Assign volunteers to scan at the venue'}
            />
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-[rgb(var(--border))] p-3">
            <ScanLine className="h-4 w-4 text-[var(--primary)]" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium">Scanner URL</p>
              <p className="truncate text-xs text-[var(--primary)]">{scannerUrl}</p>
            </div>
            <CopyButton value={scannerUrl} label="Copy URL" />
          </div>
        </div>

        <div className="space-y-4">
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
            <ul className="mt-3 grid grid-cols-2 gap-2 text-sm">
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/import`}><CalendarDays className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Import registrations</Link></li>
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/tickets`}><QrCode className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Ticket builder</Link></li>
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/booth`}><ScanLine className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Photo booth</Link></li>
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/attendance`}><Users className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Live attendance</Link></li>
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/email`}><Mail className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Compose & send</Link></li>
              <li><Link className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] p-2.5 transition hover:bg-[rgb(var(--surface))]" href={`/events/${id}/reports`}><CheckCircle2 className="h-3.5 w-3.5 text-[var(--primary)]" aria-hidden /> Reports & exports</Link></li>
            </ul>
          </div>
        </div>
      </section>
    </>
  )
}
