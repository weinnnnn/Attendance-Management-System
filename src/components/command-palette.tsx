'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  CalendarDays,
  CornerDownLeft,
  LayoutDashboard,
  LogOut,
  Moon,
  Search,
  Settings,
  ScrollText,
  Users,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { cn } from '@/lib/utils'

/* ============================================================================
 * Command palette (⌘K / Ctrl+K) — jump anywhere in the system without
 * touching the mouse. Static destinations are filtered by role; events are
 * searched live from the database. Full keyboard support: arrows, Home/End,
 * Enter to run, Esc to close.
 * ========================================================================== */

interface PaletteItem {
  id: string
  label: string
  hint?: string
  section: string
  icon: React.ComponentType<{ className?: string }>
  run: () => void
}

interface EventRow {
  id: string
  name: string
  code: string
  status: string
}

/** Any element can open the palette by dispatching this event. */
export const OPEN_PALETTE_EVENT = 'qrtams:open-palette'

export function CommandPalette({ role }: { role: string | null }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [events, setEvents] = useState<EventRow[]>([])
  const [loadedEvents, setLoadedEvents] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const close = useCallback(() => setOpen(false), [])

  // ---- global shortcut ------------------------------------------------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener(OPEN_PALETTE_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(OPEN_PALETTE_EVENT, onOpen)
    }
  }, [])

  // ---- focus management + scroll lock + esc --------------------------------
  useEffect(() => {
    if (!open) return
    const previouslyFocused = document.activeElement as HTMLElement | null
    requestAnimationFrame(() => inputRef.current?.focus())
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      previouslyFocused?.focus()
    }
  }, [open, close])

  // ---- load events once per open ------------------------------------------
  useEffect(() => {
    if (!open || loadedEvents) return
    let cancelled = false
    createClient()
      .from('events')
      .select('id, name, code, status')
      .is('deleted_at', null)
      .order('created_at', { ascending: false })
      .limit(60)
      .then(({ data }) => {
        if (!cancelled) {
          setEvents((data as EventRow[]) ?? [])
          setLoadedEvents(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, loadedEvents])

  const go = useCallback(
    (href: string) => {
      close()
      router.push(href)
    },
    [close, router]
  )

  // ---- static items ---------------------------------------------------------
  const staticItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      { id: 'nav-dashboard', label: 'Dashboard', hint: 'Overview & analytics', section: 'Go to', icon: LayoutDashboard, run: () => go('/dashboard') },
      { id: 'nav-events', label: 'Events', hint: 'All events', section: 'Go to', icon: CalendarDays, run: () => go('/events') },
    ]
    if (role === 'super_admin') {
      items.push(
        { id: 'nav-users', label: 'Users & roles', hint: 'Manage administrators', section: 'Go to', icon: Users, run: () => go('/users') },
        { id: 'nav-audit', label: 'Audit trail', hint: 'System activity history', section: 'Go to', icon: ScrollText, run: () => go('/audit') },
        { id: 'nav-settings', label: 'Settings', hint: 'Organization & email', section: 'Go to', icon: Settings, run: () => go('/settings') }
      )
    }
    items.push(
      {
        id: 'act-theme',
        label: 'Toggle dark mode',
        hint: 'Switch theme',
        section: 'Actions',
        icon: Moon,
        run: () => {
          const next = !document.documentElement.classList.contains('dark')
          document.documentElement.classList.toggle('dark', next)
          try {
            localStorage.setItem('theme', next ? 'dark' : 'light')
          } catch { /* ignore */ }
          close()
        },
      },
      {
        id: 'act-logout',
        label: 'Sign out',
        hint: 'End this session',
        section: 'Actions',
        icon: LogOut,
        run: async () => {
          close()
          const supabase = createClient()
          await supabase.auth.signOut()
          router.replace('/login')
          router.refresh()
        },
      }
    )
    return items
  }, [role, go, close, router])

  // ---- filtering ------------------------------------------------------------
  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase()
    const matchedStatic = staticItems.filter(
      (i) => !q || i.label.toLowerCase().includes(q) || i.hint?.toLowerCase().includes(q)
    )
    const eventItems: PaletteItem[] = events
      .filter((e) => !q || e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q))
      .slice(0, q ? 20 : 6)
      .map((e) => ({
        id: `event-${e.id}`,
        label: e.name,
        hint: `${e.code} · ${e.status}`,
        section: 'Events',
        icon: CalendarDays,
        run: () => go(`/events/${e.id}`),
      }))
    return [...matchedStatic, ...eventItems]
  }, [query, staticItems, events, go])

  // clamp during render — the list can shrink when the query changes
  const activeIdx = items.length ? Math.min(active, items.length - 1) : 0

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive(() => {
        if (!items.length) return 0
        return e.key === 'ArrowDown' ? (activeIdx + 1) % items.length : (activeIdx - 1 + items.length) % items.length
      })
    } else if (e.key === 'Home') {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End') {
      e.preventDefault()
      setActive(Math.max(0, items.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      items[activeIdx]?.run()
    }
  }

  // scroll the active option into view
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIdx}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIdx])

  if (!open) return null

  let lastSection = ''
  let renderIndex = -1

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/40 p-4 pt-[12dvh]" onMouseDown={close}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onMouseDown={(e) => e.stopPropagation()}
        className="glass w-full max-w-xl overflow-hidden rounded-2xl p-0"
      >
        <div className="flex items-center gap-3 border-b border-[rgb(var(--border))] px-4">
          <Search className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            placeholder="Search events, pages, actions…"
            aria-label="Search events, pages and actions"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-list"
            className="h-14 w-full bg-transparent text-sm outline-none placeholder:text-[var(--muted-foreground)]"
          />
          <kbd className="hidden shrink-0 rounded-md border border-[rgb(var(--border))] px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted-foreground)] sm:block">
            ESC
          </kbd>
        </div>

        <div ref={listRef} role="listbox" id="command-list" aria-label="Results" className="max-h-[52dvh] overflow-y-auto p-2">
          {items.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-[var(--muted-foreground)]">
              No results for “{query.trim()}”
            </p>
          ) : (
            items.map((item) => {
              const showHeader = item.section !== lastSection
              lastSection = item.section
              renderIndex += 1
              const idx = renderIndex
              return (
                <div key={item.id}>
                  {showHeader ? (
                    <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
                      {item.section}
                    </p>
                  ) : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={idx === activeIdx}
                    data-index={idx}
                    onClick={() => item.run()}
                    onMouseEnter={() => setActive(idx)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition',
                      idx === activeIdx
                        ? 'bg-[rgb(10_132_255/0.12)] text-[var(--foreground)]'
                        : 'text-[var(--foreground)]'
                    )}
                  >
                    <item.icon className={cn('h-4 w-4 shrink-0', idx === activeIdx ? 'text-[var(--primary)]' : 'text-[var(--muted-foreground)]')} aria-hidden />
                    <span className="min-w-0 flex-1 truncate font-medium">{item.label}</span>
                    {item.hint ? (
                      <span className="hidden shrink-0 text-xs text-[var(--muted-foreground)] sm:block">{item.hint}</span>
                    ) : null}
                    {idx === activeIdx ? <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden /> : null}
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="flex items-center gap-4 border-t border-[rgb(var(--border))] px-4 py-2 text-[11px] text-[var(--muted-foreground)]">
          <span className="flex items-center gap-1"><kbd className="rounded border border-[rgb(var(--border))] px-1">↑↓</kbd> navigate</span>
          <span className="flex items-center gap-1"><kbd className="rounded border border-[rgb(var(--border))] px-1">↵</kbd> open</span>
          <span className="flex items-center gap-1"><kbd className="rounded border border-[rgb(var(--border))] px-1">esc</kbd> close</span>
        </div>
      </div>
    </div>
  )
}

/** Search trigger button for the sidebar / mobile header. */
export function CommandPaletteButton({ compact }: { compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent(OPEN_PALETTE_EVENT))}
      aria-label="Search (Command K)"
      className={cn(
        'flex items-center gap-2 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.6)] text-sm text-[var(--muted-foreground)] transition hover:bg-[rgb(var(--surface))] hover:text-[var(--foreground)]',
        compact ? 'glass h-9 w-9 justify-center p-0' : 'h-9 w-full px-3'
      )}
    >
      <Search className="h-4 w-4 shrink-0" aria-hidden />
      {compact ? null : (
        <>
          <span className="flex-1 text-left">Search…</span>
          <kbd className="rounded-md border border-[rgb(var(--border))] px-1.5 py-0.5 text-[10px] font-medium">⌘K</kbd>
        </>
      )}
    </button>
  )
}
