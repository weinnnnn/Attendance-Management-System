'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  CalendarDays,
  LayoutDashboard,
  ScanLine,
  Settings,
  Users,
} from 'lucide-react'
import { cn } from '@/lib/utils'

export function AdminNav({ role, mobile }: { role: string | null; mobile?: boolean }) {
  const pathname = usePathname()
  const items = [
    { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { href: '/events', label: 'Events', icon: CalendarDays },
    ...(role === 'super_admin'
      ? [
          { href: '/users', label: 'Users & roles', icon: Users },
          { href: '/settings', label: 'Settings', icon: Settings },
        ]
      : []),
  ]

  return (
    <nav aria-label="Main navigation" className={cn('flex gap-1 overflow-x-auto', mobile ? 'px-3 py-2' : 'flex-col')}>
      {items.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(href + '/'))
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex shrink-0 items-center gap-2.5 rounded-xl px-3 py-2.5 text-sm font-medium transition',
              active
                ? 'bg-[rgb(10_132_255/0.12)] text-[var(--primary)]'
                : 'text-[var(--muted-foreground)] hover:bg-[rgb(var(--surface)/0.7)] hover:text-[var(--foreground)]'
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
            {label}
          </Link>
        )
      })}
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
