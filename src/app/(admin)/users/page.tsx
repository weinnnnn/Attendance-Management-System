'use client'

import { useEffect, useState } from 'react'
import { UserPlus } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field, Badge } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { fmtDateTime } from '@/lib/utils'

interface UserRow {
  id: string
  full_name: string
  user_roles: { role: string; is_active: boolean } | null
  is_active: boolean
  last_login_at: string | null
}

/** Administrator & volunteer-manager management (super admin only). */
export default function UsersPage() {
  const [rows, setRows] = useState<UserRow[]>([])
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ email: '', full_name: '', role: 'system_admin' as 'system_admin' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [link, setLink] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    void load()
  }, [])

  async function load() {
    const supabase = createClient()
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, is_active, last_login_at, user_roles(role, is_active)')
      .order('created_at', { ascending: false })
      .limit(200)
    setRows((data ?? []) as unknown as UserRow[])
  }

  async function invite() {
    setBusy(true)
    setError(null)
    const res = await fetch('/api/users/invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    })
    const json = (await res.json()) as { invite_link?: string; error?: string }
    setBusy(false)
    if (json.error) return setError(json.error)
    setLink(json.invite_link ?? null)
    await load()
  }

  async function toggleActive(row: UserRow) {
    const supabase = createClient()
    await supabase.from('profiles').update({ is_active: !row.is_active }).eq('id', row.id)
    if (row.user_roles) {
      await supabase.from('user_roles').update({ is_active: !row.is_active }).eq('user_id', row.id)
    }
    await load()
  }

  async function changeRole(row: UserRow, role: string) {
    const supabase = createClient()
    await supabase.from('user_roles').update({ role }).eq('user_id', row.id)
    await load()
  }

  return (
    <>
      <PageHeader
        title="Users & roles"
        description="Manage administrators. Event-specific access is granted per event in its Volunteers/Admins settings."
        actions={
          <Button onClick={() => { setOpen(true); setLink(null); setError(null) }}>
            <UserPlus className="h-4 w-4" aria-hidden /> Invite administrator
          </Button>
        }
      />

      {message ? <p role="status" className="glass mb-4 p-3 text-sm">{message}</p> : null}

      <div className="glass overflow-x-auto p-0">
        <table className="data-table w-full min-w-[640px] text-sm">
          <thead>
            <tr><th scope="col">Name</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Last login</th><th scope="col">Actions</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-medium">{r.full_name || '—'}</td>
                <td>
                  {r.user_roles ? (
                    <Select
                      aria-label={`Role for ${r.full_name}`}
                      value={r.user_roles.role}
                      onChange={(e) => changeRole(r, e.target.value)}
                      className="max-w-[180px]"
                    >
                      <option value="super_admin">Super Admin</option>
                      <option value="system_admin">System Admin</option>
                      <option value="event_admin">Event Admin</option>
                      <option value="volunteer_manager">Volunteer Manager</option>
                      <option value="volunteer">Volunteer</option>
                    </Select>
                  ) : (
                    <Badge tone="default">no role</Badge>
                  )}
                </td>
                <td><Badge tone={r.is_active ? 'success' : 'danger'}>{r.is_active ? 'active' : 'disabled'}</Badge></td>
                <td className="text-[var(--muted-foreground)]">{fmtDateTime(r.last_login_at)}</td>
                <td>
                  <Button variant="secondary" size="sm" onClick={() => toggleActive(r)}>
                    {r.is_active ? 'Deactivate' : 'Activate'}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onClose={() => setOpen(false)} title="Invite administrator">
        {link ? (
          <div className="space-y-3 text-sm">
            <p>Share this invite link — the administrator sets their own password on first login:</p>
            <code className="block truncate rounded-xl border border-[rgb(var(--border))] p-3 text-xs">{link}</code>
            <Button className="w-full" onClick={() => setOpen(false)}>Done</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Full name" htmlFor="u-name"><Input id="u-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} /></Field>
            <Field label="Email" htmlFor="u-email"><Input id="u-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
            <Field label="Role" htmlFor="u-role">
              <Select id="u-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'system_admin' })}>
                <option value="system_admin">System Admin</option>
                <option value="event_admin">Event Admin</option>
                <option value="volunteer_manager">Volunteer Manager</option>
                <option value="super_admin">Super Admin</option>
              </Select>
            </Field>
            {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
            <Button className="w-full" onClick={invite} disabled={busy}>{busy ? 'Inviting…' : 'Send invite'}</Button>
          </div>
        )}
      </Dialog>
    </>
  )
}
