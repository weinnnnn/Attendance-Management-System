'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { ScanLine } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { LogoutButton } from '@/components/logout-button'
import { ThemeToggle } from '@/components/theme-toggle'
import { Badge } from '@/components/ui/primitives'
import { fmtDateTime } from '@/lib/utils'

interface AssignedEvent {
  event_id: string
  can_scan: boolean
  can_correct: boolean
  events: { id: string; name: string; slug: string; start_at: string; venue: string | null; status: string } | null
}

/** Volunteer home: lists assigned events with their scanning URLs + registers the PWA service worker. */
export default function VolunteerHome() {
  const router = useRouter()
  const [rows, setRows] = useState<AssignedEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    // register offline app-shell cache
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }
    const supabase = createClient()
    ;(async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push('/login')
        return
      }
      const { data, error } = await supabase
        .from('event_volunteers')
        .select('event_id, can_scan, can_correct, events!inner(id, name, slug, start_at, venue, status)')
        .eq('volunteers.user_id', user.id)
        .is('events.deleted_at', null)
      if (error) setError(error.message)
      setRows((data ?? []) as unknown as AssignedEvent[])
      setLoading(false)
    })()
  }, [router])

  return (
    <main className="mx-auto w-full max-w-lg p-4">
      <header className="glass my-4 flex items-center justify-between p-4">
        <h1 className="text-lg font-semibold">My events</h1>
        <div className="flex gap-2">
          <ThemeToggle />
          <LogoutButton />
        </div>
      </header>

      {loading ? (
        <p className="glass p-6 text-center text-sm text-[var(--muted-foreground)]">Loading…</p>
      ) : error ? (
        <p role="alert" className="glass p-6 text-sm text-[var(--danger)]">{error}</p>
      ) : rows.length === 0 ? (
        <p className="glass p-6 text-center text-sm text-[var(--muted-foreground)]">
          You have no assigned events yet. Ask your event administrator.
        </p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r) =>
            r.events ? (
              <li key={r.event_id} className="glass p-4">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-medium">{r.events.name}</h2>
                  <Badge tone={r.events.status === 'ongoing' ? 'success' : 'info'}>{r.events.status}</Badge>
                </div>
                <p className="mt-1 text-sm text-[var(--muted-foreground)]">
                  {fmtDateTime(r.events.start_at)}{r.events.venue ? ` · ${r.events.venue}` : ''}
                </p>
                {r.can_scan ? (
                  <Link
                    href={`/registration/${r.events.slug}`}
                    className="mt-3 flex h-11 items-center justify-center gap-2 rounded-xl bg-[var(--primary)] font-medium text-white"
                  >
                    <ScanLine className="h-4 w-4" aria-hidden /> Open scanner
                  </Link>
                ) : (
                  <p className="mt-3 text-xs text-[var(--muted-foreground)]">Scanning disabled for your account on this event.</p>
                )}
              </li>
            ) : null
          )}
        </ul>
      )}
    </main>
  )
}
