'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowUpDown, Search, X } from 'lucide-react'

/**
 * URL-state toolbar for the events directory: search, status filter, sort.
 * The URL is the source of truth — filters survive refresh, back-button and
 * sharing. Debounced so typing feels instant.
 */
export function EventsToolbar({ resultCount }: { resultCount: number }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [q, setQ] = useState(searchParams.get('q') ?? '')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firstRender = useRef(true)

  const status = searchParams.get('status') ?? 'all'
  const sort = searchParams.get('sort') ?? 'recent'

  const setParam = (key: string, value: string) => {
    const sp = new URLSearchParams(searchParams.toString())
    if (value && value !== 'all' && !(key === 'sort' && value === 'recent')) sp.set(key, value)
    else sp.delete(key)
    const qs = sp.toString()
    startTransition(() => router.replace(qs ? `/events?${qs}` : '/events', { scroll: false }))
  }

  // Debounced search → URL
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false
      return
    }
    if (debounceRef.current) clearTimeout(debounceRef.current)
    debounceRef.current = setTimeout(() => {
      setParam('q', q.trim())
    }, 250)
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const hasFilters = (searchParams.get('q') ?? '') !== '' || status !== 'all'

  const STATUSES = ['all', 'draft', 'upcoming', 'ongoing', 'completed', 'archived']

  return (
    <div className="glass mb-4 flex flex-wrap items-center gap-2 p-3">
      <div className="relative min-w-[220px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search events by name or code…"
          aria-label="Search events"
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
        {STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setParam('status', s)}
            aria-pressed={status === s}
            className={
              'h-10 rounded-xl px-3 text-sm font-medium capitalize transition ' +
              (status === s
                ? 'bg-[rgb(10_132_255/0.12)] text-[var(--primary)]'
                : 'text-[var(--muted-foreground)] hover:bg-[rgb(var(--surface)/0.7)] hover:text-[var(--foreground)]')
            }
          >
            {s}
          </button>
        ))}
      </div>

      <div className="relative">
        <ArrowUpDown className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden />
        <select
          value={sort}
          onChange={(e) => setParam('sort', e.target.value)}
          aria-label="Sort events"
          className="h-10 appearance-none rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] pl-9 pr-8 text-sm"
        >
          <option value="recent">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="name">Name A–Z</option>
          <option value="registrations">Most registrations</option>
          <option value="date">Event date</option>
        </select>
      </div>

      <p className="w-full text-xs text-[var(--muted-foreground)] sm:w-auto sm:pl-1" aria-live="polite">
        {pending ? 'Updating…' : `${resultCount} ${resultCount === 1 ? 'event' : 'events'}`}
        {hasFilters ? ' matching your filters' : ''}
      </p>
    </div>
  )
}
