'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, X } from 'lucide-react'

/**
 * URL-state toolbar for the audit trail: text search (actor), action and
 * table filters. Same conventions as the events toolbar.
 */
export function AuditToolbar({ tables }: { tables: string[] }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [q, setQ] = useState(searchParams.get('q') ?? '')
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const firstRender = useRef(true)

  const action = searchParams.get('action') ?? 'all'
  const table = searchParams.get('table') ?? 'all'

  const setParam = (key: string, value: string) => {
    const sp = new URLSearchParams(searchParams.toString())
    if (value && value !== 'all') sp.set(key, value)
    else sp.delete(key)
    if (key !== 'page') sp.delete('page')
    const qs = sp.toString()
    startTransition(() => router.replace(qs ? `/audit?${qs}` : '/audit', { scroll: false }))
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

  const hasFilters = (searchParams.get('q') ?? '') !== '' || action !== 'all' || table !== 'all'

  return (
    <div className="glass mb-4 flex flex-wrap items-center gap-2 p-3">
      <div className="relative min-w-[220px] flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted-foreground)]" aria-hidden />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by actor name or email…"
          aria-label="Search audit trail by actor"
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

      <select
        value={action}
        onChange={(e) => setParam('action', e.target.value)}
        aria-label="Filter by action"
        className="h-10 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-3 text-sm capitalize"
      >
        <option value="all">All actions</option>
        {['insert', 'update', 'delete'].map((a) => (
          <option key={a} value={a}>{a}</option>
        ))}
      </select>

      <select
        value={table}
        onChange={(e) => setParam('table', e.target.value)}
        aria-label="Filter by table"
        className="h-10 max-w-[200px] rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-3 text-sm"
      >
        <option value="all">All tables</option>
        {tables.map((t) => (
          <option key={t} value={t}>{t.replace(/_/g, ' ')}</option>
        ))}
      </select>

      {hasFilters ? (
        <button
          type="button"
          onClick={() => startTransition(() => router.replace('/audit', { scroll: false }))}
          className="h-10 rounded-xl border border-[rgb(var(--border))] px-3 text-sm font-medium transition hover:bg-[rgb(var(--surface))]"
        >
          Clear filters
        </button>
      ) : null}

      {pending ? <p className="w-full text-xs text-[var(--muted-foreground)] sm:w-auto">Updating…</p> : null}
    </div>
  )
}
