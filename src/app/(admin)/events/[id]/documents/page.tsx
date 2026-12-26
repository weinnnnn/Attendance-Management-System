'use client'

import { useEffect, useMemo, useState } from 'react'
import { FileBadge, FileDown } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field, Badge } from '@/components/ui/primitives'
import { Select } from '@/components/ui/form'
import { fmtDateTime } from '@/lib/utils'

interface DocRow {
  id: string
  document_number: string
  status: string
  qualification_status: string
  download_token: string
  generated_at: string
  event_registrations: {
    registration_number: string
    participants: { full_name: string } | null
  } | null
}

/**
 * Post-event documents module — separate from admission tickets. Uses the
 * same template engine (kind='document'); generation respects qualification.
 */
export default function DocumentsPage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [rows, setRows] = useState<DocRow[]>([])
  const [scope, setScope] = useState<'qualified' | 'all' | 'force'>('qualified')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [docLabel, setDocLabel] = useState('Document')

  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: settings } = await supabase.from('system_settings').select('document_module_label').single()
      if (settings) setDocLabel(settings.document_module_label)
      await load(p.id)
    })
  }, [params])

  async function load(id: string) {
    const supabase = createClient()
    const { data } = await supabase
      .from('issued_documents')
      .select('id, document_number, status, qualification_status, download_token, generated_at, event_registrations(registration_number, participants(full_name))')
      .eq('event_registrations.event_id', id)
      .order('generated_at', { ascending: false })
    setRows((data ?? []) as unknown as DocRow[])
  }

  async function generate() {
    if (!eventId) return
    setBusy(true)
    setError(null)
    setMessage(null)
    const supabase = createClient()

    // target registrations
    let regIds: string[] = []
    if (scope === 'qualified') {
      const { data: evals } = await supabase
        .from('attendance_evaluations')
        .select('registration_id')
        .eq('event_id', eventId)
        .eq('status', 'qualified')
      regIds = (evals ?? []).map((e) => e.registration_id)
    } else {
      const { data: regs } = await supabase
        .from('event_registrations')
        .select('id')
        .eq('event_id', eventId)
        .eq('status', 'active')
        .is('deleted_at', null)
      regIds = (regs ?? []).map((r) => r.id)
    }

    // skip already-issued
    const { data: existing } = await supabase
      .from('issued_documents')
      .select('registration_id')
      .eq('event_registrations.event_id', eventId)
    const existingSet = new Set((existing ?? []).map((d) => d.registration_id))
    const toIssue = regIds.filter((id) => !existingSet.has(id))

    let generated = 0
    const errors: string[] = []
    for (const id of toIssue) {
      const { data, error } = await supabase.rpc('generate_document', {
        p_registration: id,
        p_force: scope === 'force',
      })
      if (error) errors.push(error.message)
      else generated += 1
    }

    setBusy(false)
    if (errors.length) setError(`${errors.length} failed; first error: ${errors[0]}`)
    setMessage(`Generated ${generated} ${docLabel.toLowerCase()}(s). ${scope === 'qualified' ? 'Only qualified participants were issued documents.' : ''}`)
    await load(eventId)
  }

  const counts = useMemo(() => ({
    total: rows.length,
    sent: rows.filter((r) => r.status === 'sent').length,
    downloaded: rows.filter((r) => r.status === 'downloaded').length,
  }), [rows])

  return (
    <>
      <PageHeader
        title={`${docLabel} issuance`}
        description="Generate and track post-event documents. Separate from admission tickets; qualification is enforced unless explicitly overridden."
        actions={
          <Button onClick={generate} disabled={busy}>
            <FileBadge className="h-4 w-4" aria-hidden /> {busy ? 'Generating…' : 'Generate documents'}
          </Button>
        }
      />

      {message ? <p role="status" className="glass mb-4 p-3 text-sm">{message}</p> : null}
      {error ? <p role="alert" className="mb-4 text-sm text-[var(--danger)]">{error}</p> : null}

      <div className="glass p-6">
        <Field label="Generate for" htmlFor="scope">
          <Select id="scope" value={scope} onChange={(e) => setScope(e.target.value as 'qualified')}>
            <option value="qualified">Qualified participants only (recommended)</option>
            <option value="all">All participants with any attendance</option>
            <option value="force">Everyone (override qualification rule)</option>
          </Select>
        </Field>
        <div className="mt-3 flex gap-6 text-sm text-[var(--muted-foreground)]">
          <span>Issued: <strong className="text-[var(--foreground)]">{counts.total}</strong></span>
          <span>Emailed: <strong className="text-[var(--foreground)]">{counts.sent}</strong></span>
          <span>Downloaded: <strong className="text-[var(--foreground)]">{counts.downloaded}</strong></span>
        </div>
      </div>

      <div className="glass mt-6 overflow-x-auto p-0">
        <table className="data-table w-full min-w-[680px] text-sm">
          <thead>
            <tr>
              <th scope="col">Doc no.</th><th scope="col">Participant</th><th scope="col">Qualification</th>
              <th scope="col">Status</th><th scope="col">Generated</th><th scope="col">Link</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-mono text-xs">{r.document_number}</td>
                <td className="font-medium">{r.event_registrations?.participants?.full_name ?? '—'}</td>
                <td><Badge tone={r.qualification_status === 'qualified' ? 'success' : 'warning'}>{r.qualification_status.replace(/_/g, ' ')}</Badge></td>
                <td><Badge tone={r.status === 'sent' ? 'success' : 'info'}>{r.status}</Badge></td>
                <td className="text-[var(--muted-foreground)]">{fmtDateTime(r.generated_at)}</td>
                <td>
                  <a
                    href={`/d/${r.download_token}`}
                    className="inline-flex items-center gap-1 text-[var(--primary)] underline-offset-4 hover:underline"
                  >
                    <FileDown className="h-3.5 w-3.5" aria-hidden /> Open
                  </a>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[var(--muted-foreground)]">
                No documents issued yet. Run the evaluation first, then generate.
              </td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </>
  )
}
