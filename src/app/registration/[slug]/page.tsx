import { notFound, redirect } from 'next/navigation'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser } from '@/lib/rbac'
import { ScannerApp, type RosterEntry } from '@/components/scanner-app'

export const dynamic = 'force-dynamic'

/**
 * Event-specific scanning URL: /registration/<slug>
 * The URL alone grants nothing — volunteers must be authenticated and their
 * assignment to THIS event is verified server-side (RLS + explicit check).
 */
export default async function ScannerPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const user = await getSessionUser()
  if (!user) redirect(`/login?next=${encodeURIComponent(`/registration/${slug}`)}`)

  const supabase = await createServerSupabase()
  const { data: event } = await supabase
    .from('events')
    .select('id, name, code, slug, start_at, venue, timezone, scan_cooldown_seconds')
    .eq('slug', slug)
    .is('deleted_at', null)
    .single()
  if (!event) notFound()

  // volunteer/admin assignment check (defense in depth beyond RLS)
  const { data: assignment } = await supabase
    .from('event_volunteers')
    .select('id, can_scan, can_correct, volunteers!inner(user_id, status)')
    .eq('event_id', event.id)
    .eq('volunteers.user_id', user.id)
    .maybeSingle()

  const isAdmin = user.role && user.role !== 'volunteer'
  if (!assignment && !isAdmin) {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <div className="glass max-w-sm p-8 text-center">
          <h1 className="text-lg font-semibold">Not authorized</h1>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            Your account is not assigned as a volunteer for this event. Contact your event administrator.
          </p>
        </div>
      </main>
    )
  }

  // The scan API only accepts ACTIVE volunteers (is_event_volunteer). Without
  // this check the page loaded normally and every scan failed with a confusing
  // "not authorized for this event".
  const volunteerStatus = (assignment?.volunteers as unknown as { status?: string } | null)?.status
  if (!isAdmin && volunteerStatus && volunteerStatus !== 'active') {
    return (
      <main className="flex min-h-dvh items-center justify-center p-6">
        <div className="glass max-w-sm p-8 text-center">
          <h1 className="text-lg font-semibold">Account not activated yet</h1>
          <p className="mt-2 text-sm text-[var(--muted-foreground)]">
            Your volunteer account is still marked “{volunteerStatus}”. Ask the event administrator to activate it on
            the Volunteers page, then reload this page to start scanning.
          </p>
        </div>
      </main>
    )
  }

  // roster: minimum necessary data only (name, reg number, token) for offline validation
  const { data: rosterRows } = await supabase
    .from('event_registrations')
    .select('id, registration_number, current_state, participants!inner(full_name), qr_tokens(token, status)')
    .eq('event_id', event.id)
    .eq('status', 'active')
    .is('deleted_at', null)
    .limit(2500)

  const roster: RosterEntry[] = (rosterRows ?? []).flatMap((r) => {
    const active = (r.qr_tokens as unknown as { token: string; status: string }[] | null)?.find((t) => t.status === 'active')
    if (!active) return []
    return [{
      registration_id: r.id,
      registration_number: r.registration_number,
      full_name: (r.participants as unknown as { full_name: string }).full_name,
      token: active.token,
      current_state: r.current_state,
    }]
  })

  return (
    <ScannerApp
      event={{
        id: event.id,
        name: event.name,
        slug: event.slug,
        venue: event.venue ?? '',
        timezone: event.timezone,
        cooldownSeconds: event.scan_cooldown_seconds,
      }}
      volunteerLabel={user.fullName || user.email}
      canCorrect={assignment?.can_correct ?? isAdmin === true}
      roster={roster}
    />
  )
}
