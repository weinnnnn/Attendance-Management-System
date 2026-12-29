import Link from 'next/link'
import { requireAdmin } from '@/lib/rbac'
import { AdminNav } from '@/components/admin-nav'
import { ThemeToggle } from '@/components/theme-toggle'
import { LogoutButton } from '@/components/logout-button'
import { CommandPalette, CommandPaletteButton } from '@/components/command-palette'

function initials(name: string, email: string): string {
  const source = name.trim() || email
  const parts = source.split(/[\s.@]+/).filter(Boolean)
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase()
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin()

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="glass sticky top-0 hidden h-dvh w-60 shrink-0 flex-col rounded-none border-y-0 border-l-0 p-4 md:flex">
        <div className="mb-5 flex items-center gap-2.5 px-1">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[var(--primary)] text-sm font-bold text-white">Q</span>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold tracking-tight leading-tight">QRTAMS</p>
            <p className="truncate text-[11px] leading-tight text-[var(--muted-foreground)]">Attendance management</p>
          </div>
        </div>
        <div className="mb-5">
          <CommandPaletteButton />
        </div>
        <AdminNav role={user.role} />
        <div className="mt-auto space-y-2 pt-4">
          <div className="flex items-center gap-2.5 rounded-xl border border-[rgb(var(--border))] p-2.5">
            <span
              aria-hidden
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[rgb(10_132_255/0.15)] text-xs font-semibold text-[var(--primary)]"
            >
              {initials(user.fullName, user.email)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold">{user.fullName || user.email}</p>
              <p className="truncate text-[11px] text-[var(--muted-foreground)]">
                {user.role?.replace('_', ' ')}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-40 flex items-center justify-between rounded-none border-x-0 border-t-0 px-4 py-3 md:hidden">
          <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--primary)] text-xs font-bold text-white">Q</span>
            QRTAMS
          </Link>
          <div className="flex items-center gap-2">
            <CommandPaletteButton compact />
            <ThemeToggle />
            <LogoutButton />
          </div>
        </header>
        <div className="border-b border-[rgb(var(--border))] md:hidden">
          <AdminNav role={user.role} mobile />
        </div>
        <main id="main" className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
      <CommandPalette role={user.role} />
    </div>
  )
}
