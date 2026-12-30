'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Mail, Send } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field, Badge } from '@/components/ui/primitives'
import { Input, Textarea, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
import { emailComposeSchema } from '@/lib/schemas'
import { fmtDateTime } from '@/lib/utils'

interface JobRow {
  id: string
  status: string
  subject: string
  total_recipients: number
  processed: number
  failed: number
  created_at: string
}

export default function EmailPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const toast = useToast()
  const [eventId, setEventId] = useState<string | null>(null)
  const [form, setForm] = useState({
    from_name: 'Events Team',
    from_address: 'events@yourdomain.com',
    reply_to: '',
    subject: 'Your ticket for {{event_name}}',
    body_html: `<p>Hello {{first_name}},</p><p>You are registered for <strong>{{event_name}}</strong> on {{event_date}} at {{event_venue}}.</p><p>Your ticket ({{ticket_number}}) is attached — present the QR code for scanning.</p>`,
    cc: '',
    bcc: '',
    attachment_kind: 'ticket_pdf' as 'ticket_pdf' | 'ticket_link' | 'none',
  })
  const [onlyUnsent, setOnlyUnsent] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<string | null>(null)
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [failures, setFailures] = useState<{ to_email: string; error_message: string | null }[]>([])
  const [showPreview, setShowPreview] = useState(false)
  const [retrying, setRetrying] = useState<string | null>(null)

  useMemo(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: jobRows } = await supabase
        .from('email_jobs')
        .select('id, status, subject, total_recipients, processed, failed, created_at')
        .eq('event_id', p.id)
        .order('created_at', { ascending: false })
        .limit(20)
      setJobs((jobRows ?? []) as JobRow[])
      const jobIds = (jobRows ?? []).map((j) => j.id)
      if (jobIds.length) {
        const { data: failedLogs } = await supabase
          .from('email_logs')
          .select('to_email, error_message')
          .in('job_id', jobIds)
          .eq('status', 'failed')
          .order('created_at', { ascending: false })
          .limit(10)
        setFailures((failedLogs ?? []) as { to_email: string; error_message: string | null }[])
      }
      const { data: settings } = await supabase.from('system_settings').select('default_sender_name, org_email').single()
      if (settings) {
        setForm((f) => ({ ...f, from_name: settings.default_sender_name ?? f.from_name, from_address: settings.org_email ?? f.from_address }))
      }
    })
  }, [params])

  const sampleHtml = form.body_html
    .replace(/\{\{first_name\}\}/g, 'Juan')
    .replace(/\{\{participant_name\}\}/g, 'Juan Dela Cruz')
    .replace(/\{\{event_name\}\}/g, 'Sample Event')
    .replace(/\{\{event_date\}\}/g, '01 Jan 2026, 8:00 AM')
    .replace(/\{\{event_venue\}\}/g, 'Main Auditorium')
    .replace(/\{\{ticket_number\}\}/g, 'TK-SAMPLE-00001')
    .replace(/\{\{registration_number\}\}/g, 'REG-SAMPLE-00001')

  async function send() {
    if (!eventId) return
    setError(null)
    const parsed = emailComposeSchema.safeParse({ ...form, reply_to: form.reply_to || undefined })
    if (!parsed.success) return setError(parsed.error.issues.map((i) => i.message).join('; '))
    setSending(true)

    const supabase = createClient()
    // recipients: registrations with tickets; optionally only those never emailed
    const query = supabase
      .from('event_registrations')
      .select('id, participants!inner(email), tickets(status)')
      .eq('event_id', eventId)
      .eq('status', 'active')
      .is('deleted_at', null)
      .not('participants.email', 'is', null)
    const { data: regs } = await query
    let ids = (regs ?? [])
      .filter((r) => r.tickets?.some((t: { status: string }) => t.status !== 'revoked'))
      .map((r) => r.id)

    if (onlyUnsent && ids.length) {
      const { data: emailedLogs } = await supabase
        .from('email_jobs')
        .select('id')
        .eq('event_id', eventId)
      const jobIds = (emailedLogs ?? []).map((j) => j.id)
      if (jobIds.length) {
        const { data: sentLogs } = await supabase
          .from('email_logs')
          .select('registration_id')
          .in('job_id', jobIds)
          .in('status', ['sent', 'delivered'])
        const sentIds = new Set((sentLogs ?? []).map((l) => l.registration_id))
        ids = ids.filter((id) => !sentIds.has(id))
      }
    }

    // An empty list must stop here: the send API reads an explicit list as
    // "exactly these people", and we never want a resend to everyone by accident.
    if (!ids.length) {
      setSending(false)
      const none = 'Nothing to send — every participant with a ticket has already received this email.'
      setResult(none)
      toast.info(none)
      return
    }

    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...parsed.data, event_id: eventId, registration_ids: ids }),
    })
    const json = (await res.json()) as { queued?: number; error?: string }
    setSending(false)
    if (!res.ok) {
      toast.error('Failed to create email job', json.error ?? 'Please try again.')
      return setError(json.error ?? 'Failed to create email job')
    }
    // start sending immediately — don't wait for the daily cron
    const workerMsg = await triggerWorker()
    setResult(
      `Queued ${json.queued} personalized emails. ${workerMsg ?? ''}`.trim()
    )
    toast.success(
      `${json.queued ?? 0} emails queued`,
      workerMsg ? workerMsg.replace(/^Worker: /, '') : 'Sending started immediately.'
    )
    await refreshJobs()
    router.refresh()
  }

  /** Re-queue only the failed recipients of a job, then run the worker. */
  async function retryFailed(job: JobRow) {
    if (!job.id || retrying === job.id) return
    setRetrying(job.id)
    setError(null)
    try {
      const res = await fetch(`/api/email/jobs/${job.id}/retry`, { method: 'POST' })
      const json = (await res.json()) as { requeued?: number; error?: string }
      if (!res.ok) {
        toast.error('Could not retry this job', json.error ?? 'Please try again.')
        return setError(json.error ?? 'Could not retry this job')
      }
      setResult(`Retrying ${json.requeued} failed email${json.requeued === 1 ? '' : 's'}…`)
      const workerMsg = await triggerWorker()
      setResult(workerMsg ?? 'Worker finished.')
      if (workerMsg?.includes('failed.')) toast.success('Retry finished', workerMsg.replace(/^Worker: /, ''))
    } finally {
      setRetrying(null)
      await refreshJobs()
      router.refresh()
    }
  }

  async function refreshJobs() {
    if (!eventId) return
    const supabase = createClient()
    const { data: jobRows } = await supabase
      .from('email_jobs')
      .select('id, status, subject, total_recipients, processed, failed, created_at')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(20)
    setJobs((jobRows ?? []) as JobRow[])
    const jobIds = (jobRows ?? []).map((j) => j.id)
    if (jobIds.length) {
      const { data: failedLogs } = await supabase
        .from('email_logs')
        .select('to_email, error_message')
        .in('job_id', jobIds)
        .eq('status', 'failed')
        .order('created_at', { ascending: false })
        .limit(10)
      setFailures((failedLogs ?? []) as { to_email: string; error_message: string | null }[])
    } else {
      setFailures([])
    }
  }

  async function triggerWorker(): Promise<string | null> {
    // the worker drains up to ~500 emails per run; keep calling until the
    // queue is empty so "Send to participants" really sends to everyone now
    let sent = 0
    let failed = 0
    let remaining = 0
    for (let i = 0; i < 8; i++) {
      const res = await fetch('/api/email/process', { method: 'POST' })
      if (res.status === 401) return 'Worker could not start (authorization). Emails will send on the daily schedule — try "Run worker now" again.'
      const json = (await res.json()) as { sent?: number; failed?: number; remaining?: number; error?: string }
      sent += json.sent ?? 0
      failed += json.failed ?? 0
      remaining = json.remaining ?? 0
      // a job whose provider is unconfigured is marked failed and skipped;
      // report it but keep the counts of everything that did go out
      if (json.error) return `Worker: ${sent} sent, ${failed} failed. ${json.error}`
      if (!remaining) break
    }
    return remaining
      ? `Worker: ${sent} sent, ${failed} failed, ${remaining} still queued — click "Run worker now" to continue.`
      : `Worker: ${sent} sent, ${failed} failed. Queue is empty.`
  }

  async function runWorkerNow() {
    setError(null)
    setResult('Running worker…')
    const msg = await triggerWorker()
    setResult(msg ?? 'Worker finished.')
    await refreshJobs()
    router.refresh()
  }

  return (
    <>
      <PageHeader
        title="Email tickets"
        description="Compose personalized ticket emails. Bulk sending runs through a background queue with per-recipient tracking."
        actions={
          <Button variant="secondary" onClick={runWorkerNow}>
            Run worker now
          </Button>
        }
      />

      {result ? (
        <p role="status" className="glass mb-4 p-3 text-sm">
          {result}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mb-4 text-sm text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="glass space-y-4 p-6">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="From name" htmlFor="from-name"><Input id="from-name" value={form.from_name} onChange={(e) => setForm({ ...form, from_name: e.target.value })} /></Field>
            <Field
              label="From address"
              htmlFor="from-addr"
              hint="Must match your provider: Gmail SMTP → your full Gmail address; Resend test mode → onboarding@resend.dev (sends only to the account owner) until a domain is verified."
            >
              <Input id="from-addr" type="email" value={form.from_address} onChange={(e) => setForm({ ...form, from_address: e.target.value })} />
            </Field>
            <Field label="CC" htmlFor="cc" hint="Comma-separated"><Input id="cc" value={form.cc} onChange={(e) => setForm({ ...form, cc: e.target.value })} /></Field>
            <Field label="BCC" htmlFor="bcc" hint="Comma-separated"><Input id="bcc" value={form.bcc} onChange={(e) => setForm({ ...form, bcc: e.target.value })} /></Field>
          </div>
          <Field label="Subject" htmlFor="subj" hint="Placeholders: {{first_name}} {{event_name}} {{event_date}} {{ticket_number}} …">
            <Input id="subj" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
          </Field>
          <Field label="Body (HTML)" htmlFor="body">
            <Textarea id="body" rows={10} value={form.body_html} onChange={(e) => setForm({ ...form, body_html: e.target.value })} className="font-mono text-xs" />
          </Field>
          <Field label="Attachment" htmlFor="att">
            <Select id="att" value={form.attachment_kind} onChange={(e) => setForm({ ...form, attachment_kind: e.target.value as 'ticket_pdf' })}>
              <option value="ticket_pdf">Attach ticket PDF</option>
              <option value="ticket_link">Secure download link</option>
              <option value="none">No attachment</option>
            </Select>
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={onlyUnsent} onChange={(e) => setOnlyUnsent(e.target.checked)} />
            Only send to participants who have not received this email yet (resend-safe)
          </label>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => setShowPreview(true)}>
              <Mail className="h-4 w-4" aria-hidden /> Preview
            </Button>
            <Button onClick={send} disabled={sending}>
              <Send className="h-4 w-4" aria-hidden /> {sending ? 'Queuing…' : 'Send to participants'}
            </Button>
          </div>
        </div>

        <div className="glass p-6">
          <h2 className="font-semibold">Email jobs</h2>
          {jobs.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--muted-foreground)]">No email jobs yet for this event.</p>
          ) : (
            <table className="data-table mt-3 w-full text-sm">
              <thead>
                <tr><th scope="col">Subject</th><th scope="col">Status</th><th scope="col">Sent</th><th scope="col">Failed</th><th scope="col">Created</th><th scope="col"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="max-w-[200px] truncate">{j.subject}</td>
                    <td>
                      <Badge tone={j.status === 'completed' ? 'success' : j.status === 'failed' ? 'danger' : 'info'}>{j.status}</Badge>
                    </td>
                    <td className="tabular-nums">{j.processed}/{j.total_recipients}</td>
                    <td className="tabular-nums">{j.failed}</td>
                    <td className="text-[var(--muted-foreground)]">{fmtDateTime(j.created_at)}</td>
                    <td className="text-right">
                      {j.failed > 0 && j.status !== 'processing' ? (
                        <Button variant="secondary" className="px-2 py-1 text-xs" onClick={() => retryFailed(j)} disabled={retrying === j.id}>
                          {retrying === j.id ? 'Retrying…' : 'Retry failed'}
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {failures.length > 0 ? (
            <div className="mt-4 rounded-xl border border-[rgb(var(--border))] p-3">
              <h3 className="text-sm font-semibold text-[var(--danger)]">Recent send failures</h3>
              <ul className="mt-2 space-y-1 text-xs">
                {failures.map((f, i) => (
                  <li key={i} className="text-[var(--muted-foreground)]">
                    <span className="font-medium text-[var(--danger)]">{f.to_email}</span>
                    {f.error_message ? ` — ${f.error_message}` : ''}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                Common causes: unverified “From address” on your email provider, or wrong provider credentials. Fix the cause (System settings → Email provider → Send test email), then use “Retry failed” next to the job — it re-sends only to the failed recipients, never to everyone.
              </p>
            </div>
          ) : null}
          <p className="mt-3 text-xs text-[var(--muted-foreground)]">
            Sending runs immediately when you click “Send to participants”, and the daily schedule clears anything left over. Use “Run worker now” anytime to retry or continue a queue.
          </p>
        </div>
      </div>

      <Dialog open={showPreview} onClose={() => setShowPreview(false)} title="Email preview (sample data)" wide>
        <div className="rounded-xl border border-[rgb(var(--border))] p-4 text-sm">
          <p><strong>Subject:</strong> {form.subject.replace(/\{\{event_name\}\}/g, 'Sample Event')}</p>
          <hr className="my-3 border-[rgb(var(--border))]" />
          <div dangerouslySetInnerHTML={{ __html: sampleHtml }} />
        </div>
      </Dialog>
    </>
  )
}
