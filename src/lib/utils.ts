import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Display timestamps in the configured timezone (default Asia/Manila), DD MMM YYYY per spec §21. */
export function fmtDateTime(iso: string | null | undefined, tz = 'Asia/Manila'): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso))
}

export function fmtTime(iso: string | null | undefined, tz = 'Asia/Manila'): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(iso))
}

export function fmtDate(iso: string | null | undefined, tz = 'Asia/Manila'): string {
  if (!iso) return '—'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(iso))
}

/** Compact relative time — "just now", "5m ago", "3h ago", "2d ago". */
export function fmtRelative(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '—'
  const diffMs = now.getTime() - new Date(iso).getTime()
  if (diffMs < 0) return '—'
  const m = Math.floor(diffMs / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.floor(h / 24)
  if (d < 30) return `${d}d ago`
  return fmtDate(iso)
}

/** Short month-day label for chart ticks (e.g. "14 Feb"). */
export function fmtDayShort(iso: string | null | undefined): string {
  if (!iso) return ''
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(new Date(iso))
}
