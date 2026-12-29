import Link from 'next/link'
import { ChevronLeft, ChevronRight, Pencil, PlusCircle, ShieldCheck, Trash2 } from 'lucide-react'
import { createServerSupabase } from '@/lib/supabase/server'
import { requireSuperAdmin } from '@/lib/rbac'
import { PageHeader, Badge } from '@/components/ui/primitives'
import { AuditToolbar } from '@/components/audit-toolbar'
import { fmtRelative } from '@/lib/utils'

export const dynamic = 'force-dynamic'

const PAGE_SIZE = 50

/** Tables wired to the audit trigger (0001_init.sql) — offered as filters. */
const AUDITED_TABLES = [
  'events',
  'participants',
  'event_registrations',
  'qr_tokens',
  'tickets',
  'attendance_corrections',
  'issued_documents',
  'templates',
  'email_jobs',
  'user_roles',
  'volunteers',
]

const ACTION_META: Record<string, { icon: React.ComponentType<{ className?: string }>; tone: string }> = {
  insert: { icon: PlusCircle, tone: 'text-[var(--success)]' },
  update: { icon: Pencil, tone: 'text-[var(--primary)]' },
  delete: { icon: Trash2, tone: 'text-[var(--danger)]' },
}

interface AuditRow {
  id: string
  actor_id: string | null
  action: string
  table_name: string
  row_id: string | null
  created_at: string
  actor: { full_name: string | null; email: string } | null
}

function initials(name: string | null | undefined, email?: string): string {
  const source = (name ?? '').trim() || email || '?'
  const parts = source.split(/[\s.@]+/).filter(Boolean)
  return (parts[0]?.[0] ?? '?').toUpperCase() + (parts[1]?.[0] ?? '').toUpperCase()
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; action?: string; table?: string; page?: string }>
}) {
  await requireSuperAdmin()
  const supabase = await createServerSupabase()
  const sp = await searchParams
  const now = new Date()

  const q = (sp.q ?? '').trim().toLowerCase()
  const page = Math.max(1, Number(sp.page ?? 1) || 1)

  // Actor search resolves profile ids first — embed filters are unreliable
  // across PostgREST versions; two indexed lookups are exact.
  let actorIds: string[] | null = null
  if (q) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id')
      .or(`full_name.ilike.%${q}%,email.ilike.%${q}%`)
      .limit(25)
    actorIds = (profiles ?? []).map((p) => p.id)
    if (actorIds.length === 0) {
      return (
        <>
          <PageHeader title="Audit trail" description="Every create, update and delete across the system — who, what, when." />
          <AuditToolbar tables={AUDITED_TABLES} />
          <div className="glass p-10 text-center text-sm text-[var(--muted-foreground)]">
            No activity records match “{q}”.
          </div>
        </>
      )
    }
  }

  let query = supabase
    .from('audit_logs')
    .select('id, actor_id, action, table_name, row_id, created_at, actor:profiles(full_name, email)', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1)

  if (actorIds) query = query.in('actor_id', actorIds)
  if (sp.action && sp.action !== 'all') query = query.eq('action', sp.action)
  if (sp.table && sp.table !== 'all') query = query.eq('table_name', sp.table)

  const { data, count } = await query
  const rows = (data ?? []) as unknown as AuditRow[]
  const totalPages = Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE))

  const pageHref = (p: number) => {
    const params = new URLSearchParams()
    if (q) params.set('q', q)
    if (sp.action && sp.action !== 'all') params.set('action', sp.action)
    if (sp.table && sp.table !== 'all') params.set('table', sp.table)
    if (p > 1) params.set('page', String(p))
    const qs = params.toString()
    return qs ? `/audit?${qs}` : '/audit'
  }

  return (
    <>
      <PageHeader
        title="Audit trail"
        description="Every create, update and delete across the system — who, what, when. Retained for accountability."
      />

      <AuditToolbar tables={AUDITED_TABLES} />

      <div className="glass overflow-hidden">
        <div className="overflow-x-auto">
          <table className="data-table w-full">
            <thead>
              <tr>
                <th scope="col">Action</th>
                <th scope="col">Actor</th>
                <th scope="col">Table</th>
                <th scope="col">Record</th>
                <th scope="col" className="text-right">When</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const meta = ACTION_META[r.action]
                const Icon = meta?.icon ?? ShieldCheck
                return (
                  <tr key={r.id}>
                    <td>
                      <span className="flex items-center gap-2">
                        <Icon className={`h-4 w-4 ${meta?.tone ?? 'text-[var(--muted-foreground)]'}`} aria-hidden />
                        <Badge
                          tone={
                            r.action === 'insert' ? 'success' : r.action === 'delete' ? 'danger' : r.action === 'update' ? 'info' : 'default'
                          }
                        >
                          {r.action}
                        </Badge>
                      </span>
                    </td>
                    <td>
                      <span className="flex items-center gap-2">
                        <span
                          aria-hidden
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[rgb(10_132_255/0.15)] text-[10px] font-semibold text-[var(--primary)]"
                        >
                          {initials(r.actor?.full_name, r.actor?.email)}
                        </span>
                        <span className="min-w-0">
                          <span className="block truncate text-sm font-medium">
                            {r.actor?.full_name || r.actor?.email || (r.actor_id ? 'Deleted user' : 'System')}
                          </span>
                          {r.actor?.email ? (
                            <span className="block truncate text-xs text-[var(--muted-foreground)]">{r.actor.email}</span>
                          ) : null}
                        </span>
                      </span>
                    </td>
                    <td>
                      <code className="rounded bg-[rgb(var(--surface))] px-1.5 py-0.5 text-xs">
                        {r.table_name}
                      </code>
                    </td>
                    <td>
                      {r.row_id ? (
                        <code className="text-xs text-[var(--muted-foreground)]" title={r.row_id}>
                          …{r.row_id.slice(-8)}
                        </code>
                      ) : (
                        <span className="text-xs text-[var(--muted-foreground)]">—</span>
                      )}
                    </td>
                    <td className="text-right">
                      <time dateTime={r.created_at} title={new Date(r.created_at).toLocaleString()} className="text-xs text-[var(--muted-foreground)]">
                        {fmtRelative(r.created_at, now)}
                      </time>
                    </td>
                  </tr>
                )
              })}
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-[var(--muted-foreground)]">
                    No activity records found{q ? ` for “${q}”` : ''} with these filters.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        {totalPages > 1 ? (
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-[rgb(var(--border))] px-4 py-3 text-sm">
            <p className="text-xs text-[var(--muted-foreground)]">
              Page {page} of {totalPages} · {(count ?? 0).toLocaleString()} records
            </p>
            <div className="flex gap-2">
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-[rgb(var(--border))] px-3 transition hover:bg-[rgb(var(--surface))]"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
                </Link>
              ) : (
                <span className="inline-flex h-9 items-center gap-1 rounded-xl border border-[rgb(var(--border))] px-3 opacity-40">
                  <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
                </span>
              )}
              {page < totalPages ? (
                <Link
                  href={pageHref(page + 1)}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-[rgb(var(--border))] px-3 transition hover:bg-[rgb(var(--surface))]"
                >
                  Next <ChevronRight className="h-4 w-4" aria-hidden />
                </Link>
              ) : (
                <span className="inline-flex h-9 items-center gap-1 rounded-xl border border-[rgb(var(--border))] px-3 opacity-40">
                  Next <ChevronRight className="h-4 w-4" aria-hidden />
                </span>
              )}
            </div>
          </nav>
        ) : null}
      </div>
    </>
  )
}
