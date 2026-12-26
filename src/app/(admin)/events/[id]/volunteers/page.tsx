'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus, Copy } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field, Badge } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { fmtDateTime } from '@/lib/utils'

interface VolunteerRow {
  id: string
  label: string
  status: string
  activated_at: string | null
  event_volunteers: { id: string; event_id: string; can_scan: boolean; can_correct: boolean }[]
  profiles: { full_name: string; id: string } | null
}

/**
 * Volunteer management. Invites are sent through Supabase Auth's admin API —
 * which requires the service role key — so this page calls a server route
 * (/api/volunteers/invite) instead of doing it client-side. Toggling and
 * assignment run under the admin's own session via RLS.
 */
export default function VolunteersPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const [eventId, setEventId] = useState<string | null>(null)
  const [rows, setRows] = useState<VolunteerRow[]>([])
  const [inviteOpen, setInviteOpen] = useState(false)
  const [form, setForm] = useState({ email: '', full_name: '', label: 'Volunteer 01', can_correct: false })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [inviteLink, setInviteLink] = useState<string | null>(null)

  useMemo(() => {
    params.then(async (p) => {
      setEventId(p.id)
      await load(p.id)
    })
  }, [params])

  async function load(id: string) {
    const supabase = createClient()
    const { data } = await supabase
      .from('volunteers')
      .select('id, label, status, activated_at, event_volunteers!left(event_id, can_scan, can_correct), profiles!left(full_name)')
      .filter('event_volunteers.event_id', 'eq', id)
    setRows((data ?? []) as unknown as VolunteerRow[])
  }

  async function invite() {
    if (!eventId) return
    setError(null)
    if (!form.email || !form.full_name) return setError('Email and name are required')
    setBusy(true)
    const res = await fetch('/api/volunteers/invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...form, event_id: eventId }),
    })
    const json = (await res.json()) as { invite_link?: string; error?: string }
    setBusy(false)
    if (json.error) return setError(json.error)
    setInviteLink(json.invite_link ?? null)
    if (eventId) await load(eventId)
    router.refresh()
  }

  async function toggleStatus(row: VolunteerRow) {
    const supabase = createClient()
    const next = row.status === 'active' ? 'inactive' : 'active'
    await supabase
      .from('volunteers')
      .update({
        status: next,
        ...(next === 'active' ? { activated_at: new Date().toISOString() } : { deactivated_at: new Date().toISOString() }),
      })
      .eq('id', row.id)
    await supabase.from('event_volunteers').update({ status: next }).eq('volunteer_id', row.id).eq('event_id', eventId)
    if (eventId) await load(eventId)
  }

  async function toggleCorrect(row: VolunteerRow) {
    const supabase = createClient()
    const ev = row.event_volunteers?.[0]
    if (!ev) return
    await supabase.from('event_volunteers').update({ can_correct: !ev.can_correct }).eq('id', ev.id)
    if (eventId) await load(eventId)
  }

  return (
    <>
      <PageHeader
        title="Volunteers"
        description="Each volunteer gets individual credentials. They can only scan events assigned to them."
        actions={
          <Button onClick={() => { setInviteOpen(true); setInviteLink(null); setError(null) }}>
            <UserPlus className="h-4 w-4" aria-hidden /> Invite volunteer
          </Button>
        }
      />

      <div className="glass overflow-x-auto p-0">
        <table className="data-table w-full min-w-[640px] text-sm">
          <thead>
            <tr>
              <th scope="col">Label</th><th scope="col">Name</th><th scope="col">Status</th>
              <th scope="col">May correct attendance</th><th scope="col">Activated</th><th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-medium">{r.label}</td>
                <td>{r.profiles?.full_name ?? '—'}</td>
                <td><Badge tone={r.status === 'active' ? 'success' : r.status === 'invited' ? 'warning' : 'default'}>{r.status}</Badge></td>
                <td>
                  <Button variant="ghost" size="sm" onClick={() => toggleCorrect(r)} disabled={!r.event_volunteers?.length}>
                    {r.event_volunteers?.[0]?.can_correct ? 'Yes' : 'No'}
                  </Button>
                </td>
                <td className="text-[var(--muted-foreground)]">{fmtDateTime(r.activated_at)}</td>
                <td>
                  <Button variant="secondary" size="sm" onClick={() => toggleStatus(r)}>
                    {r.status === 'active' ? 'Deactivate' : 'Activate'}
                  </Button>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[var(--muted-foreground)]">No volunteers assigned yet.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <Dialog open={inviteOpen} onClose={() => setInviteOpen(false)} title="Invite volunteer">
        {inviteLink ? (
          <div className="space-y-4">
            <p className="text-sm">Share this invitation link with the volunteer — they will set their own password on first login:</p>
            <div className="flex items-center gap-2 rounded-xl border border-[rgb(var(--border))] p-3">
              <code className="min-w-0 flex-1 truncate text-xs">{inviteLink}</code>
              <Button variant="ghost" size="sm" onClick={() => navigator.clipboard.writeText(inviteLink)} aria-label="Copy invitation link">
                <Copy className="h-4 w-4" aria-hidden />
              </Button>
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              (Email delivery of invites uses the configured email provider when EMAIL_WEBHOOK/SMTP is set up; otherwise send the link manually.)
            </p>
            <Button className="w-full" onClick={() => setInviteOpen(false)}>Done</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Full name" htmlFor="v-name"><Input id="v-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
            <Field label="Email" htmlFor="v-email"><Input id="v-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Label" htmlFor="v-label" hint="Shown on scan results, e.g. Volunteer 01"><Input id="v-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.can_correct} onChange={(e) => setForm({ ...form, can_correct: e.target.checked })} />
              Allow manual attendance corrections
            </label>
            {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
            <Button className="w-full" onClick={invite} disabled={busy}>{busy ? 'Inviting…' : 'Create & invite'}</Button>
          </div>
        )}
      </Dialog>
    </>
  )
}
