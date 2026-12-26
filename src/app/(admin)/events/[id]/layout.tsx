import { notFound } from 'next/navigation'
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
      <header className="glass rounded-none border-x-0 border-t-0 px-4 pt-4 sm:px-6 lg:px-8">
        <h1 className="text-xl font-semibold tracking-tight">{event.name}</h1>
        <p className="mt-0.5 text-sm text-[var(--muted-foreground)]">
          {event.code} · {event.status} · scanning URL <span className="text-[var(--primary)]">/registration/{event.slug}</span>
        </p>
        <EventNav eventId={event.id} slug={event.slug} canManage={canManage} />
      </header>
      <div className="p-4 sm:p-6 lg:p-8">{children}</div>
    </div>
  )
}
