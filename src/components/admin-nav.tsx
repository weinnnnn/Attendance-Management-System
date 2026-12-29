'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  CalendarDays,
  LayoutDashboard,
  ScanLine,
  ScrollText,
  Settings,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

/* Nav destination grouped by section — mirrors how professional consoles
 * separate "daily work" from "administration". */

interface NavItem {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string }>
}

const CORE_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/events', label: 'Events', icon: CalendarDays },
]

const ADMIN_ITEMS: NavItem[] = [
  { href: '/audit', label: 'Audit trail', icon: ScrollText },
  { href: '/users', label: 'Users & roles', icon: Users },
  { href: '/settings', label: 'Settings', icon: Settings },
]

function NavLink({ item, active }: { item: NavItem; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition',
        active
          ? 'bg-[rgb(10_132_255/0.12)] text-[var(--primary)]'
          : 'text-[var(--muted-foreground)] hover:bg-[rgb(var(--surface)/0.7)] hover:text-[var(--foreground)]'
      )}
    >
      <item.icon className="h-4 w-4" aria-hidden />
      {item.label}
    </Link>
  )
}

export function AdminNav({ role, mobile }: { role: string | null; mobile?: boolean }) {
  const pathname = usePathname()
  const isActive = (href: string) =>
    pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'))

  if (mobile) {
    const items = [...CORE_ITEMS, ...(role === 'super_admin' ? ADMIN_ITEMS : [])]
    return (
      <nav aria-label="Main navigation" className="flex gap-1 overflow-x-auto px-3 py-2">
        {items.map((item) => (
          <NavLink key={item.href} item={item} active={isActive(item.href)} />
        ))}
      </nav>
    )
  }

  return (
    <nav aria-label="Main navigation" className="flex flex-col gap-4">
      <div>
        {CORE_ITEMS.map((item) => (
          <NavLink key={item.href} item={item} active={isActive(item.href)} />
        ))}
      </div>
      {role === 'super_admin' ? (
        <div>
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--muted-foreground)]">
            Administration
          </p>
          {ADMIN_ITEMS.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(item.href)} />
          ))}
        </div>
      ) : null}
    </nav>
  )
}

export function EventNav({ eventId, slug, canManage }: { eventId: string; slug: string; canManage: boolean }) {
  const pathname = usePathname()
  const base = `/events/${eventId}`
  const items = [
    { href: base, label: 'Overview' },
    { href: `${base}/participants`, label: 'Participants' },
    ...(canManage
      ? [
          { href: `${base}/import`, label: 'Import' },
          { href: `${base}/tickets`, label: 'Tickets' },
          { href: `${base}/email`, label: 'Email' },
          { href: `${base}/booth`, label: 'Photo booth' },
          { href: `${base}/volunteers`, label: 'Volunteers' },
          { href: `${base}/evaluation`, label: 'Evaluation' },
          { href: `${base}/documents`, label: 'Documents' },
          { href: `${base}/reports`, label: 'Reports' },
        ]
      : []),
    { href: `${base}/attendance`, label: 'Attendance' },
    { href: `/registration/${slug}`, label: 'Scan', icon: ScanLine },
  ]

  return (
    <nav aria-label="Event sections" className="flex gap-1 overflow-x-auto px-4 py-2 text-sm">
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 font-medium transition',
              active
                ? 'bg-[rgb(10_132_255/0.12)] text-[var(--primary)]'
                : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'
            )}
          >
            {Icon ? <Icon className="h-4 w-4" aria-hidden /> : null}
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
