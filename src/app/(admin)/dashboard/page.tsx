import Link from 'next/link'
import {
  Activity,
  CalendarPlus,
  CheckCircle2,
  FileBadge,
  LogIn,
  Pencil,
  PlusCircle,
  ScanLine,
  Trash2,
  Users,
} from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { PageHeader, StatCard, Badge } from '@/components/ui/primitives'
import { NewEventButton } from '@/components/new-event-button'
import { BarList, DonutChart, Sparkline, TrendChart, type BarItem, type TrendPoint } from '@/components/charts'
import { fmtDateTime, fmtRelative } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const MANILA_TZ = 'Asia/Manila'
const DAY_MS = 86400000

/** Local (Manila) YYYY-MM-DD for a timestamp. */
function localDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: MANILA_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
}

function greeting(now = new Date()): string {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: MANILA_TZ, hour: 'numeric', hour12: false }).format(now))
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

function prettyTable(t: string): string {
  return t.replace(/_/g, ' ')
}

const AUDIT_ICON: Record<string, { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  insert: { icon: PlusCircle, tone: 'text-[var(--success)]' },
  update: { icon: Pencil, tone: 'text-[var(--primary)]' },
  delete: { icon: Trash2, tone: 'text-[var(--danger)]' },
  login: { icon: LogIn, tone: 'text-[var(--muted-foreground)]' },
}

interface AuditRow {
  id: string
  action: string
  table_name: string
  created_at: string
  actor: { full_name: string | null; email: string } | null
}

export default async function DashboardPage() {
  const user = await requireAdmin()
  const supabase = await createServerSupabase()
  const now = new Date()
  const since14d = new Date(now.getTime() - 13 * DAY_MS).toISOString()
  const isSuperAdmin = user.role === 'super_admin'

  const [eventsRes, regsRes, scansRes, evalTotalRes, evalQualRes, auditRes] = await Promise.all([
    supabase
      .from('events')
      .select('id, name, code, slug, status, start_at, venue, event_registrations(count)')
      .is('deleted_at', null)
      .order('created_at', { ascending: false }),
    supabase.from('event_registrations').select('current_state').is('deleted_at', null),
    supabase
      .from('attendance_logs')
      .select('scanned_at')
      .gte('scanned_at', since14d)
      .order('scanned_at', { ascending: false })
      .limit(5000),
    supabase.from('attendance_evaluations').select('id', { count: 'exact', head: true }),
    supabase.from('attendance_evaluations').select('id', { count: 'exact', head: true }).eq('status', 'qualified'),
    // audit_logs is super-admin-only (RLS) — skip the call entirely otherwise
    isSuperAdmin
      ? supabase
          .from('audit_logs')
          .select('id, action, table_name, created_at, actor:profiles(full_name, email)')
          .order('created_at', { ascending: false })
          .limit(8)
      : Promise.resolve({ data: null, error: null }),
  ])

  const eventList = (eventsRes.data ?? []).map((e) => ({
    ...e,
    regs: e.event_registrations?.[0]?.count ?? 0,
  }))
  const regStates = (regsRes.data ?? []).map((r) => r.current_state as string)
  const scans = (scansRes.data ?? []).map((s) => s.scanned_at as string)
  const auditRows = (auditRes.data ?? []) as unknown as AuditRow[] | null

  const upcoming = eventList.filter((e) => e.status === 'upcoming').length
  const ongoing = eventList.filter((e) => e.status === 'ongoing').length

  // ---- scans per day, last 14 days (Manila) ---------------------------------
  const days: string[] = []
  for (let i = 13; i >= 0; i--) days.push(localDay(new Date(now.getTime() - i * DAY_MS).toISOString()))
  const scanByDay = new Map<string, number>(days.map((d) => [d, 0]))
  for (const s of scans) {
    const d = localDay(s)
    if (scanByDay.has(d)) scanByDay.set(d, (scanByDay.get(d) ?? 0) + 1)
  }
  const trend: TrendPoint[] = days.map((d) => ({ day: d, value: scanByDay.get(d) ?? 0 }))
  const last7 = trend.slice(-7).reduce((a, p) => a + p.value, 0)
  const prev7 = trend.slice(0, 7).reduce((a, p) => a + p.value, 0)

  // ---- attendance state donut ----------------------------------------------
  const stateCount = (s: string) => regStates.filter((x) => x === s).length
  const donutSegments = [
    { label: 'Timed in', value: stateCount('timed_in'), color: '#30d158' },
    { label: 'Timed out', value: stateCount('timed_out'), color: '#0a84ff' },
    { label: 'Not arrived', value: stateCount('not_arrived'), color: '#98989d' },
  ]

  // ---- top events by registrations -----------------------------------------
  const topEvents: BarItem[] = [...eventList]
    .sort((a, b) => b.regs - a.regs)
    .slice(0, 5)
    .map((e) => ({ label: e.name, value: e.regs, href: `/events/${e.id}` }))

  const statusTone = (s: string) =>
    s === 'ongoing' ? 'success' : s === 'upcoming' ? 'info' : s === 'draft' ? 'warning' : 'default'

  const dateLabel = new Intl.DateTimeFormat('en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: MANILA_TZ,
  }).format(now)

  return (
    <>
      <PageHeader
        title={`${greeting(now)}${user.fullName ? ', ' + user.fullName : ''}`}
        description={`${dateLabel} · organization-wide overview`}
        actions={user.role !== 'event_admin' ? <NewEventButton /> : undefined}
      />

      {/* ---- KPI row ---- */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Events" value={eventList.length} hint={`${upcoming} upcoming · ${ongoing} ongoing`} />
        <StatCard label="Registered participants" value={regStates.length} hint="across all events" />
        <StatCard
          label="Attendance scans"
          value={scans.length}
          hint={last7 > 0 ? `${last7} in the last 7 days` : 'none in the last 7 days'}
        />
        <StatCard
          label="Qualified"
          value={evalQualRes.count ?? 0}
          tone="success"
          hint={`of ${evalTotalRes.count ?? 0} evaluated`}
        />
      </div>

      {/* ---- charts row ---- */}
      <section className="mt-6 grid gap-4 lg:grid-cols-5">
        <div className="glass p-5 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold">Attendance scans</h2>
              <p className="text-xs text-[var(--muted-foreground)]">Last 14 days, all events</p>
            </div>
            <div className="flex items-center gap-2">
              {last7 !== prev7 ? (
                <Badge tone={last7 > prev7 ? 'success' : 'warning'}>
                  {last7 > prev7 ? '▲' : '▼'} {Math.abs(last7 - prev7)} vs previous week
                </Badge>
              ) : null}
              <Sparkline values={trend.map((p) => p.value)} />
            </div>
          </div>
          <TrendChart points={trend} ariaLabel="Attendance scans per day for the last 14 days" />
        </div>

        <div className="glass p-5 lg:col-span-2">
          <h2 className="font-semibold">Attendance state</h2>
          <p className="mb-4 text-xs text-[var(--muted-foreground)]">All registrations, right now</p>
          <DonutChart
            segments={donutSegments}
            total={regStates.length}
            centerLabel="participants"
          />
        </div>
      </section>

      {/* ---- ranked + activity ---- */}
      <section className="mt-4 grid gap-4 lg:grid-cols-5">
        <div className="glass p-5 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-semibold">Top events by registrations</h2>
              <p className="text-xs text-[var(--muted-foreground)]">Click a bar to open the event</p>
            </div>
            <Link href="/events" className="text-sm text-[var(--primary)] underline-offset-4 hover:underline">
              View all →
            </Link>
          </div>
          <BarList items={topEvents} ariaLabel="Top events by registration count" />
        </div>

        {isSuperAdmin ? (
          <div className="glass p-5 lg:col-span-2">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold">
                <Activity className="h-4 w-4 text-[var(--primary)]" aria-hidden /> Recent activity
              </h2>
              <Link href="/audit" className="text-sm text-[var(--primary)] underline-offset-4 hover:underline">
                Full trail →
              </Link>
            </div>
            <ul className="divide-y divide-[rgb(var(--border)/0.6)]">
              {(auditRows ?? []).map((a) => {
                const meta = AUDIT_ICON[a.action] ?? AUDIT_ICON.login
                const Icon = meta.icon
                return (
                  <li key={a.id} className="flex items-center gap-3 py-2.5">
                    <Icon className={`h-4 w-4 shrink-0 ${meta.tone}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        <span className="font-medium">{a.actor?.full_name || a.actor?.email || 'System'}</span>{' '}
                        <span className="text-[var(--muted-foreground)]">
                          {a.action}d {prettyTable(a.table_name)}
                        </span>
                      </p>
                    </div>
                    <time dateTime={a.created_at} className="shrink-0 text-xs text-[var(--muted-foreground)]">
                      {fmtRelative(a.created_at, now)}
                    </time>
                  </li>
                )
              })}
              {!auditRows || auditRows.length === 0 ? (
                <li className="py-6 text-center text-sm text-[var(--muted-foreground)]">
                  No recorded activity yet — actions appear here as they happen.
                </li>
              ) : null}
            </ul>
          </div>
        ) : (
          <div className="glass p-5 lg:col-span-2">
            <h2 className="font-semibold">Quick actions</h2>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <Link href="/events" className="rounded-xl border border-[rgb(var(--border))] p-3 text-sm font-medium transition hover:bg-[rgb(var(--surface))]">
                <CalendarPlus className="mb-2 h-4 w-4 text-[var(--primary)]" aria-hidden /> New event
              </Link>
              <Link href="/events" className="rounded-xl border border-[rgb(var(--border))] p-3 text-sm font-medium transition hover:bg-[rgb(var(--surface))]">
                <ScanLine className="mb-2 h-4 w-4 text-[var(--primary)]" aria-hidden /> Scan stations
              </Link>
              <Link href="/events" className="rounded-xl border border-[rgb(var(--border))] p-3 text-sm font-medium transition hover:bg-[rgb(var(--surface))]">
                <Users className="mb-2 h-4 w-4 text-[var(--primary)]" aria-hidden /> Participants
              </Link>
              <Link href="/events" className="rounded-xl border border-[rgb(var(--border))] p-3 text-sm font-medium transition hover:bg-[rgb(var(--surface))]">
                <FileBadge className="mb-2 h-4 w-4 text-[var(--primary)]" aria-hidden /> Documents
              </Link>
            </div>
          </div>
        )}
      </section>

      {/* ---- events list ---- */}
      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Recent events</h2>
          <Link href="/events" className="text-sm text-[var(--primary)] underline-offset-4 hover:underline">
            All events →
          </Link>
        </div>
        {eventList.length === 0 ? (
          <div className="glass p-8 text-center text-sm text-[var(--muted-foreground)]">
            No events yet.{' '}
            <Link href="/events" className="text-[var(--primary)] underline-offset-4 hover:underline">
              Create your first event
            </Link>{' '}
            — the dashboard fills in as you go.
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {eventList.slice(0, 6).map((e) => (
              <li key={e.id}>
                <Link href={`/events/${e.id}`} className="glass block h-full p-4 transition hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <p className="min-w-0 font-medium">{e.name}</p>
                    <Badge tone={statusTone(e.status) as 'success'}>{e.status}</Badge>
                  </div>
                  <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                    {fmtDateTime(e.start_at, MANILA_TZ)} · {e.venue || 'No venue set'}
                  </p>
                  <div className="mt-3 flex items-center gap-4 text-xs text-[var(--muted-foreground)]">
                    <span className="flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" aria-hidden /> {e.regs.toLocaleString()} registered
                    </span>
                    <span className="flex items-center gap-1">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> {e.code}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
