import Link from 'next/link'
import { Download } from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { Badge, EmptyState } from '@/components/ui/primitives'
import { ParticipantsToolbar } from '@/components/participants-toolbar'
import { fmtDateTime } from '@/lib/utils'

export const dynamic = 'force-dynamic'

interface RegRow {
  id: string
  registration_number: string
  status: string
  current_state: string
  accumulated_minutes: number
  created_at: string
  participants: { full_name: string; email: string | null; phone: string | null; organization: string | null } | null
}

export default async function ParticipantsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ q?: string; status?: string }>
}) {
  const { id } = await params
  const sp = await searchParams
  await requireAdmin()
  const supabase = await createServerSupabase()

  let query = supabase
    .from('event_registrations')
    .select('id, registration_number, status, current_state, accumulated_minutes, created_at, participants!inner(id, full_name, email, phone, organization)')
    .eq('event_id', id)
    .is('deleted_at', null)
    .order('seq', { ascending: true })
    .limit(500)

  const q = (sp.q ?? '').trim()
  if (q) query = query.or(`participants.full_name.ilike.%${q}%,registration_number.ilike.%${q}%,participants.email.ilike.%${q}%`)
  const status = sp.status ?? 'all'
  if (status === 'active') query = query.eq('status', 'active')
  else if (status === 'cancelled') query = query.eq('status', 'cancelled')
  else if (status === 'arrived') query = query.neq('current_state', 'not_arrived')
  else if (status === 'not_arrived') query = query.eq('current_state', 'not_arrived')

  const { data } = await query
  const rows = (data ?? []) as unknown as RegRow[]

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Participants</h2>
          <p className="text-sm text-[var(--muted-foreground)]">
            {(rows.length === 500 ? '500+' : rows.length.toLocaleString())} shown{q || status !== 'all' ? ' matching' : ''} ·{' '}
            {rows.filter((r) => r.current_state === 'timed_in').length} timed in now
          </p>
        </div>
        <Link
          href={`/events/${id}/reports`}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-4 text-sm font-medium transition hover:bg-[rgb(var(--surface))]"
        >
          <Download className="h-4 w-4" aria-hidden /> Export full list
        </Link>
      </div>

      <ParticipantsToolbar eventId={id} />

      {rows.length === 0 ? (
        q || status !== 'all' ? (
          <EmptyState
            title="No participants match your filters"
            description={`Nothing found${q ? ` for “${q}”` : ''}${status !== 'all' ? ` with status “${status.replace('_', ' ')}”` : ''}. Try a different search or clear the filters.`}
          />
        ) : (
          <EmptyState
            title="No participants yet"
            description="Import registrations from a CSV/Excel file, or add your first participant manually."
            action={
              <Link
                href={`/events/${id}/import`}
                className="mt-2 inline-flex h-10 items-center rounded-xl bg-[var(--primary)] px-4 text-sm font-medium text-white transition hover:brightness-110"
              >
                Import registrations
              </Link>
            }
          />
        )
      ) : (
        <div className="glass overflow-x-auto p-0">
          <table className="data-table w-full min-w-[760px] text-sm">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Reg. number</th>
                <th scope="col">Status</th>
                <th scope="col">Attendance</th>
                <th scope="col">Registered</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const p = r.participants
                return (
                  <tr key={r.id}>
                    <td className="tabular-nums">{r.registration_number?.split('-').pop()}</td>
                    <td className="font-medium">
                      {p?.full_name ?? '—'}
                      {p?.organization ? (
                        <span className="block text-xs font-normal text-[var(--muted-foreground)]">{p.organization}</span>
                      ) : null}
                    </td>
                    <td className="text-[var(--muted-foreground)]">{p?.email ?? '—'}</td>
                    <td className="font-mono text-xs">{r.registration_number}</td>
                    <td>
                      <Badge tone={r.status === 'active' ? 'success' : 'danger'}>{r.status}</Badge>
                      {r.current_state !== 'not_arrived' ? (
                        <Badge tone={r.current_state === 'timed_in' ? 'info' : 'default'}>{r.current_state.replace('_', ' ')}</Badge>
                      ) : null}
                    </td>
                    <td className="tabular-nums">{r.accumulated_minutes} min</td>
                    <td className="text-[var(--muted-foreground)]">{fmtDateTime(r.created_at)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length === 500 ? (
        <p className="mt-2 text-xs text-[var(--muted-foreground)]">
          Showing the first 500 — refine your search or use Reports to export the complete list.
        </p>
      ) : null}
    </>
  )
}
