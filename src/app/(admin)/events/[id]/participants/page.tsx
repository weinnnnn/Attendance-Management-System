import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin } from '@/lib/rbac'
import { Badge } from '@/components/ui/primitives'
import { AddParticipantButton } from '@/components/add-participant-button'
import { fmtDateTime } from '@/lib/utils'

export const dynamic = 'force-dynamic'

export default async function ParticipantsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ q?: string }>
}) {
  const { id } = await params
  const { q } = await searchParams
  await requireAdmin()
  const supabase = await createServerSupabase()

  let query = supabase
    .from('event_registrations')
    .select('id, registration_number, status, current_state, accumulated_minutes, custom_data, created_at, participants!inner(id, full_name, email, phone, organization, course_position)')
    .eq('event_id', id)
    .is('deleted_at', null)
    .order('seq', { ascending: true })
    .limit(500)
  if (q) query = query.or(`participants.full_name.ilike.%${q}%,registration_number.ilike.%${q}%,participants.email.ilike.%${q}%`)

  const { data: rows } = await query

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">Participants</h2>
        <div className="flex flex-wrap items-center gap-2">
          <form action="" className="flex gap-2">
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder="Search name, email, reg no."
              aria-label="Search participants"
              className="h-10 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-3 text-sm"
            />
          </form>
          <AddParticipantButton eventId={id} />
        </div>
      </div>

      <div className="glass overflow-x-auto p-0">
        <table className="data-table w-full min-w-[720px] text-sm">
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
            {(rows ?? []).map((r) => {
              const p = r.participants as unknown as { full_name: string; email: string | null }
              return (
                <tr key={r.id}>
                  <td className="tabular-nums">{r.registration_number?.split('-').pop()}</td>
                  <td className="font-medium">{p.full_name}</td>
                  <td className="text-[var(--muted-foreground)]">{p.email ?? '—'}</td>
                  <td className="font-mono text-xs">{r.registration_number}</td>
                  <td>
                    <Badge tone={r.status === 'active' ? 'success' : 'danger'}>{r.status}</Badge>
                    {r.current_state !== 'not_arrived' ? <Badge tone={r.current_state === 'timed_in' ? 'info' : 'default'}>{r.current_state.replace('_', ' ')}</Badge> : null}
                  </td>
                  <td className="tabular-nums">{r.accumulated_minutes} min</td>
                  <td className="text-[var(--muted-foreground)]">{fmtDateTime(r.created_at)}</td>
                </tr>
              )
            })}
            {(rows ?? []).length === 0 ? (
              <tr>
                <td colSpan={7} className="p-8 text-center text-[var(--muted-foreground)]">
                  No participants yet — import registrations or add manually.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--muted-foreground)]">Showing up to 500 participants. Use search or exports for full lists.</p>
    </>
  )
}
