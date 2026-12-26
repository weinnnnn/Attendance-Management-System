import Link from 'next/link'
import { requireAdmin } from '@/lib/rbac'
import { AdminNav } from '@/components/admin-nav'
import { ThemeToggle } from '@/components/theme-toggle'
import { LogoutButton } from '@/components/logout-button'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAdmin()

  return (
    <div className="flex min-h-dvh">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:z-50 focus:rounded focus:bg-white focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="glass sticky top-0 hidden h-dvh w-60 shrink-0 flex-col rounded-none border-y-0 border-l-0 p-4 md:flex">
        <Link href="/dashboard" className="mb-6 block px-2 text-lg font-semibold tracking-tight">
          QRTAMS
        </Link>
        <AdminNav role={user.role} />
        <div className="mt-auto space-y-2 pt-4 text-sm">
          <p className="truncate px-2 font-medium">{user.fullName || user.email}</p>
          <p className="truncate px-2 text-xs text-[var(--muted-foreground)]">{user.role?.replace('_', ' ')}</p>
          <div className="flex gap-2 px-2 pt-2">
            <ThemeToggle />
            <LogoutButton />
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="glass sticky top-0 z-40 flex items-center justify-between rounded-none border-x-0 border-t-0 px-4 py-3 md:hidden">
          <Link href="/dashboard" className="font-semibold">
            QRTAMS
          </Link>
          <div className="flex items-center gap-2">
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
    </div>
  )
}
