import Link from 'next/link'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { PageHeader, StatCard } from '@/components/ui/primitives'

export const dynamic = 'force-dynamic'

export default async function DashboardPage() {
  const user = await requireAdmin()
  const supabase = await createServerSupabase()

  const [events, regs, logs, evals, docs] = await Promise.all([
    supabase.from('events').select('id, name, status, start_at, slug, code').is('deleted_at', null),
    supabase.from('event_registrations').select('id, status', { count: 'exact' }).is('deleted_at', null),
    supabase.from('attendance_logs').select('id', { count: 'exact' }),
    supabase.from('attendance_evaluations').select('id, status'),
    supabase.from('issued_documents').select('id', { count: 'exact' }),
  ])

  const eventList = events.data ?? []
  const count = (s: string) => eventList.filter((e) => e.status === s).length
  const qualified = (evals.data ?? []).filter((e) => e.status === 'qualified').length

  return (
    <>
      <PageHeader
        title={`Welcome${user.fullName ? ', ' + user.fullName : ''}`}
        description="Organization-wide overview of events, participants and attendance."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <StatCard label="Total events" value={eventList.length} />
        <StatCard label="Upcoming" value={count('upcoming')} />
        <StatCard label="Ongoing" value={count('ongoing')} tone="success" />
        <StatCard label="Completed" value={count('completed')} />
        <StatCard label="Registered participants" value={regs.count ?? 0} />
        <StatCard label="Attendance records" value={logs.count ?? 0} />
        <StatCard label="Qualified participants" value={qualified} tone="success" />
        <StatCard label="Issued documents" value={docs.count ?? 0} />
      </div>

      <section className="mt-8">
        <h2 className="mb-3 text-lg font-semibold">Recent events</h2>
        {eventList.length === 0 ? (
          <div className="glass p-8 text-center text-sm text-[var(--muted-foreground)]">
            No events yet.{' '}
            <Link href="/events" className="text-[var(--primary)] underline-offset-4 hover:underline">
              Create your first event
            </Link>
            .
          </div>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {eventList.slice(0, 9).map((e) => (
              <li key={e.id}>
                <Link
                  href={`/events/${e.id}`}
                  className="glass block p-4 transition hover:shadow-md"
                >
                  <p className="font-medium">{e.name}</p>
                  <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                    {e.code} · {e.status} · /registration/{e.slug}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  )
}
