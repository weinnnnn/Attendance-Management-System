import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ChevronRight } from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireAdmin, isAdminRole } from '@/lib/rbac'
import { EventNav } from '@/components/admin-nav'

export const dynamic = 'force-dynamic'

export default async function EventLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const user = await requireAdmin()
  const supabase = await createServerSupabase()
  const { data: event } = await supabase
    .from('events')
    .select('id, name, code, slug, status')
    .eq('id', id)
    .single()
  if (!event) notFound()

  const canManage = isAdminRole(user.role)

  return (
    <div className="-mx-4 -mt-4 sm:-mx-6 sm:-mt-6 lg:-mx-8 lg:-mt-8">
      <header className="glass rounded-none border-x-0 border-t-0 px-4 pt-3 sm:px-6 lg:px-8">
        {/* Breadcrumbs — orientation within the admin hierarchy. */}
        <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
          <Link href="/dashboard" className="rounded px-0.5 transition hover:text-[var(--foreground)]">
            Home
          </Link>
          <ChevronRight className="h-3 w-3" aria-hidden />
          <Link href="/events" className="rounded px-0.5 transition hover:text-[var(--foreground)]">
            Events
          </Link>
          <ChevronRight className="h-3 w-3" aria-hidden />
          <span aria-current="page" className="max-w-[40vw] truncate font-medium text-[var(--foreground)] sm:max-w-none">
            {event.name}
          </span>
        </nav>
        <h1 className="mt-1.5 text-xl font-semibold tracking-tight">{event.name}</h1>
        <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
          {event.code} · {event.status} · scanning URL <span className="text-[var(--primary)]">/registration/{event.slug}</span>
        </p>
        <EventNav eventId={event.id} slug={event.slug} canManage={canManage} />
      </header>
      <div className="p-4 sm:p-6 lg:p-8">{children}</div>
    </div>
  )
}
