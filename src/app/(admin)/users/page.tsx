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
  email: string | null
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
  const [result, setResult] = useState<{
    email_sent: boolean
    email_error?: string | null
    temp_password?: string
    message?: string
    existing?: boolean
  } | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [resetTarget, setResetTarget] = useState<UserRow | null>(null)

  async function resetFor(row: UserRow) {
    setResetTarget(row)
    setError(null)
    setOpen(true)
    setResult(null)
    await submit({ email: row.email, action: 'reset_password' })
  }

  useEffect(() => {
    void load()
  }, [])

  async function load() {
    const supabase = createClient()
    const { data } = await supabase
      .from('profiles')
      .select('id, full_name, is_active, last_login_at, email, user_roles(role, is_active)')
      .order('created_at', { ascending: false })
      .limit(200)
    setRows((data ?? []) as unknown as UserRow[])
  }

  async function submit(payload: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    const res = await fetch('/api/users/invite', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = (await res.json()) as {
      ok?: boolean
      email_sent?: boolean
      email_error?: string | null
      temp_password?: string
      message?: string
      existing?: boolean
      error?: string
    }
    setBusy(false)
    if (json.error) return setError(json.error)
    setResult({
      email_sent: json.email_sent ?? false,
      email_error: json.email_error,
      temp_password: json.temp_password,
      message: json.message,
      existing: json.existing,
    })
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
          <Button onClick={() => { setOpen(true); setResult(null); setError(null); setResetTarget(null) }}>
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
                  <div className="flex gap-2">
                    <Button variant="secondary" size="sm" onClick={() => toggleActive(r)}>
                      {r.is_active ? 'Deactivate' : 'Activate'}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => resetFor(r)}>
                      Reset password
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onClose={() => { setOpen(false); setResetTarget(null) }} title={resetTarget ? `Reset password — ${resetTarget.full_name || resetTarget.email}` : 'Invite administrator'}>
        {result ? (
          <div className="space-y-3 text-sm">
            {result.message ? (
              <p className="text-[var(--muted-foreground)]">{result.message}</p>
            ) : result.email_sent ? (
              <p className="text-[var(--success)]">
                {resetTarget ? 'Password reset — ' : 'Account created — '}
                the credentials were emailed to <strong>{resetTarget?.email ?? form.email}</strong>. They'll be asked
                to set their own password on first login.
              </p>
            ) : (
              <div className="space-y-2">
                <p className="text-[var(--warning)]">
                  {resetTarget ? 'Password reset, but the email could not be sent' : 'Account created, but the email could not be sent'}
                  {result.email_error ? `: ${result.email_error}` : ''}. Share these credentials with them manually:
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 truncate rounded-xl border border-[rgb(var(--border))] p-3 text-xs">{result.temp_password}</code>
                  <Button
                    variant="secondary"
                    onClick={() => navigator.clipboard?.writeText(`${result.temp_password}`)}
                  >
                    Copy
                  </Button>
                </div>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Email: {resetTarget?.email ?? form.email} · They log in at /login and are immediately asked to set a new password.
                </p>
              </div>
            )}
            <Button className="w-full" onClick={() => setOpen(false)}>Done</Button>
          </div>
        ) : resetTarget ? (
          <p className="text-sm text-[var(--muted-foreground)]">Generating a new password…</p>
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
            <p className="text-xs text-[var(--muted-foreground)]">
              The system generates a temporary password and emails it to them automatically — no invite links. They set
              their own password on first login.
            </p>
            {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
            <Button className="w-full" onClick={() => submit(form)} disabled={busy}>{busy ? 'Creating…' : 'Create account & email credentials'}</Button>
          </div>
        )}
      </Dialog>
    </>
  )
}
