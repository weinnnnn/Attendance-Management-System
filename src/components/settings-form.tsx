'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'

export function SettingsForm({
  initial,
}: {
  initial: Record<string, string | number>
}) {
  const router = useRouter()
  const [form, setForm] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null)

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [k]: e.target.value })

  /** Sends one real message through the saved provider to the organization email. */
  async function sendTestEmail() {
    setTesting(true)
    setTestResult(null)
    try {
      const res = await fetch('/api/settings/test-email', { method: 'POST' })
      const json = (await res.json()) as { ok?: boolean; provider?: string; to?: string; error?: string }
      if (res.ok && json.ok) {
        setTestResult({ ok: true, text: `Test email sent to ${json.to} via ${json.provider}. Check the inbox (and the spam folder).` })
      } else {
        setTestResult({ ok: false, text: json.error ?? 'The test email could not be sent.' })
      }
    } catch {
      setTestResult({ ok: false, text: 'Network error — the test email could not be sent.' })
    } finally {
      setTesting(false)
    }
  }

  async function save() {
    setSaving(true)
    setError(null)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const { error } = await supabase
      .from('system_settings')
      .update({ ...form, retention_days: Number(form.retention_days), updated_by: user?.id })
      .eq('id', 1)
    setSaving(false)
    if (error) return setError(error.message)
    setMessage('Settings saved.')
    router.refresh()
  }

  return (
    <div className="glass max-w-2xl space-y-4 p-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Organization name" htmlFor="org-name"><Input id="org-name" value={String(form.org_name)} onChange={set('org_name')} /></Field>
        <Field label="Organization email" htmlFor="org-email"><Input id="org-email" type="email" value={String(form.org_email)} onChange={set('org_email')} /></Field>
        <Field label="Default sender name" htmlFor="sender"><Input id="sender" value={String(form.default_sender_name)} onChange={set('default_sender_name')} /></Field>
        <Field
          label="Email provider"
          htmlFor="provider"
          hint="Credentials live in server env vars, never here. Save first, then send a test email to confirm the saved provider works on this deployment."
        >
          <Select id="provider" value={String(form.email_provider)} onChange={set('email_provider')}>
            <option value="resend">Resend</option>
            <option value="brevo">Brevo</option>
            <option value="smtp">SMTP</option>
          </Select>
        </Field>
        <Field label="Timezone" htmlFor="tz"><Input id="tz" value={String(form.timezone)} onChange={set('timezone')} /></Field>
        <Field label="Currency" htmlFor="cur"><Input id="cur" value={String(form.currency)} onChange={set('cur')} /></Field>
        <Field label="Date format" htmlFor="df"><Input id="df" value={String(form.date_format)} onChange={set('df')} /></Field>
        <Field label="Language" htmlFor="lang">
          <Select id="lang" value={String(form.language)} onChange={set('language')}>
            <option value="en">English (primary)</option>
            <option value="fil">Filipino</option>
          </Select>
        </Field>
        <Field label="Data retention (days)" htmlFor="ret"><Input id="ret" type="number" value={Number(form.retention_days)} onChange={set('retention_days')} /></Field>
        <Field label="Document module label" htmlFor="doc-label" hint="Displayed name of the post-event document module">
          <Input id="doc-label" value={String(form.document_module_label)} onChange={set('document_module_label')} />
        </Field>
      </div>
      {message ? <p role="status" className="text-sm text-[var(--success)]">{message}</p> : null}
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      {testResult ? (
        <p role={testResult.ok ? 'status' : 'alert'} className={`text-sm ${testResult.ok ? 'text-[var(--success)]' : 'text-[var(--danger)]'}`}>
          {testResult.text}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save settings'}</Button>
        <Button variant="secondary" onClick={sendTestEmail} disabled={testing}>
          {testing ? 'Sending test email…' : 'Send test email'}
        </Button>
      </div>
    </div>
  )
}
