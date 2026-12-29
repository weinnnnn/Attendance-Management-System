'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, X } from 'lucide-react'
import { AddParticipantButton } from '@/components/add-participant-button'

/**
 * URL-state toolbar for the participants directory: debounced search and a
 * status filter. Matches the events toolbar conventions.
 */
export function ParticipantsToolbar({ eventId }: { eventId: string }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [q, setQ] = useState(searchParams.get('q') ?? '')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firstRender = useRef(true)

  const status = searchParams.get('status') ?? 'all'

  const setParam = (key: string, value: string) => {
    const sp = new URLSearchParams(searchParams.toString())
    if (value && value !== 'all') sp.set(key, value)
    else sp.delete(key)
    const qs = sp.toString()
    const base = `/events/${eventId}/participants`
    startTransition(() => router.replace(qs ? `${base}?${qs}` : base, { scroll: false }))
  }

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => setParam('q', q.trim()), 250)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  return (
    <div className="glass mb-4 flex flex-wrap items-center gap-2 p-3">
      <div className="relative min-w-[220px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, email or registration number…"
          aria-label="Search participants"
          className="h-10 w-full rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] pl-9 pr-9 text-sm outline-none transition placeholder:text-[var(--muted-foreground)]"
        />
        {q ? (
          <button
            type="button"
            onClick={() => setQ('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--muted-foreground)] transition hover:text-[var(--foreground)]"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </div>

      <div className="flex flex-wrap gap-1" role="group" aria-label="Filter by status">
        {[
          { v: 'all', l: 'All' },
          { v: 'active', l: 'Active' },
          { v: 'cancelled', l: 'Cancelled' },
          { v: 'arrived', l: 'Attended' },
          { v: 'not_arrived', l: 'Not arrived' },
        ].map((s) => (
          <button
            key={s.v}
            type="button"
            onClick={() => setParam('status', s.v)}
            aria-pressed={status === s.v}
            className={
              'h-10 rounded-xl px-3 text-sm font-medium transition ' +
              (status === s.v
                ? 'bg-[rgb(10_132_255/0.12)] text-[var(--primary)]'
                : 'text-[var(--muted-foreground)] hover:bg-[rgb(var(--surface)/0.7)] hover:text-[var(--foreground)]')
            }
          >
            {s.l}
          </button>
        ))}
      </div>

      <AddParticipantButton eventId={eventId} />

      {pending ? (
        <p className="w-full text-xs text-[var(--muted-foreground)]" aria-live="polite">
          Updating…
        </p>
      ) : null}
    </div>
  )
}
