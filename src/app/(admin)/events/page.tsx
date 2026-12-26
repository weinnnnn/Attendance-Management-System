import Link from 'next/link'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { PageHeader, Badge } from '@/components/ui/primitives'
import { NewEventButton } from '@/components/new-event-button'
import { fmtDateTime } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function EventsPage() {
  const user = await requireAdmin()
  const supabase = await createServerSupabase()

  const { data: events } = await supabase
    .from('events')
    .select('id, name, code, slug, status, start_at, venue, archived_at')
    .is('deleted_at', null)
    .order('created_at', { ascending: false })

  const tone = (s: string) =>
    s === 'ongoing' ? 'success' : s === 'upcoming' ? 'info' : s === 'archived' ? 'default' : s === 'draft' ? 'warning' : 'default'

  return (
    <>
      <PageHeader
        title="Events"
        description="Create, manage and monitor events. Each event has its own scanning URL."
        actions={user.role !== 'event_admin' ? <NewEventButton /> : undefined}
      />
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
        {(events ?? []).map((e) => (
          <Link key={e.id} href={`/events/${e.id}`} className="glass block p-5 transition hover:shadow-md">
            <div className="flex items-start justify-between gap-2">
              <h2 className="font-semibold">{e.name}</h2>
              <Badge tone={tone(e.status) as 'success'}>{e.status}</Badge>
            </div>
            <dl className="mt-3 space-y-1 text-sm text-[var(--muted-foreground)]">
              <div>Code: {e.code}</div>
              <div>Starts: {fmtDateTime(e.start_at)}</div>
              <div>Venue: {e.venue ?? '—'}</div>
              <div className="truncate">
                Scanner URL: <span className="text-[var(--primary)]">/registration/{e.slug}</span>
              </div>
            </dl>
          </Link>
        ))}
        {(events ?? []).length === 0 ? (
          <p className="glass col-span-full p-8 text-center text-sm text-[var(--muted-foreground)]">
            No events yet — create one to get started.
          </p>
        ) : null}
      </div>
    </>
  )
}
