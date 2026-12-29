import Link from 'next/link'
import { CalendarDays, MapPin, ScanLine, Users } from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { PageHeader, Badge, EmptyState } from '@/components/ui/primitives'
import { NewEventButton } from '@/components/new-event-button'
import { EventsToolbar } from '@/components/events-toolbar'
import { fmtDateTime } from '@/lib/utils'

export const dynamic = 'force-dynamic'

interface EventRow {
  id: string
  name: string
  code: string
  slug: string
  status: string
  start_at: string | null
  venue: string | null
  archived_at: string | null
  event_registrations: { count: number }[] | null
}

export default async function EventsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string; sort?: string }>
}) {
  const user = await requireAdmin()
  const supabase = await createServerSupabase()
  const sp = await searchParams

  let query = supabase
    .from('events')
    .select('id, name, code, slug, status, start_at, venue, archived_at, event_registrations(count)')
    .is('deleted_at', null)

  const q = (sp.q ?? '').trim().toLowerCase()
  if (q) {
    // name/code search — OR across two columns
    query = query.or(`name.ilike.%${q}%,code.ilike.%${q}%`)
  }
  if (sp.status && sp.status !== 'all') {
    query = query.eq('status', sp.status)
  }

  const sort = sp.sort ?? 'recent'
  if (sort === 'oldest') query = query.order('created_at', { ascending: true })
  else if (sort === 'name') query = query.order('name', { ascending: true })
  else if (sort === 'date') query = query.order('start_at', { ascending: false, nullsFirst: false })
  else query = query.order('created_at', { ascending: false })
  // "registrations" sorts client-side below (count embed not orderable server-side)

  const { data } = await query
  const events = (data ?? []) as unknown as EventRow[]

  const rows = events.map((e) => ({
    ...e,
    regs: e.event_registrations?.[0]?.count ?? 0,
  }))
  if (sort === 'registrations') rows.sort((a, b) => b.regs - a.regs)

  const tone = (s: string) =>
    s === 'ongoing' ? 'success' : s === 'upcoming' ? 'info' : s === 'archived' ? 'default' : s === 'draft' ? 'warning' : 'default'

  return (
    <>
      <PageHeader
        title="Events"
        description="Create, manage and monitor events. Each event has its own scanning URL."
        actions={user.role !== 'event_admin' ? <NewEventButton /> : undefined}
      />

      <EventsToolbar resultCount={rows.length} />

      {rows.length === 0 ? (
        q || (sp.status && sp.status !== 'all') ? (
          <EmptyState
            title="No events match your filters"
            description={`Nothing found${q ? ` for “${q}”` : ''}${sp.status && sp.status !== 'all' ? ` with status “${sp.status}”` : ''}. Try a different search or clear the filters.`}
          />
        ) : (
          <EmptyState
            title="No events yet"
            description="Create your first event to start importing participants, building tickets and tracking attendance."
            action={user.role !== 'event_admin' ? <NewEventButton /> : undefined}
          />
        )
      ) : (
        <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
          {rows.map((e) => (
            <li key={e.id}>
              <Link
                href={`/events/${e.id}`}
                className="glass flex h-full flex-col p-5 transition hover:shadow-md"
              >
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold leading-snug">{e.name}</h2>
                  <Badge tone={tone(e.status) as 'success'}>{e.status}</Badge>
                </div>
                <p className="mt-1 text-xs text-[var(--muted-foreground)]">
                  {e.code}
                  {e.archived_at ? ' · archived' : ''}
                </p>
                <dl className="mt-3 space-y-1.5 text-sm text-[var(--muted-foreground)]">
                  <div className="flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <dd>{e.start_at ? fmtDateTime(e.start_at) : 'Date not set'}</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <dd className="truncate">{e.venue || 'No venue set'}</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <dd>
                      <span className="font-semibold text-[var(--foreground)]">{e.regs.toLocaleString()}</span>{' '}
                      registered
                    </dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <ScanLine className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    <dd className="truncate">
                      <span className="text-[var(--primary)]">/registration/{e.slug}</span>
                    </dd>
                  </div>
                </dl>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
