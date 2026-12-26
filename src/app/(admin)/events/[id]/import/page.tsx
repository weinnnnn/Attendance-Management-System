'use client'

import { useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { FileUp, ArrowRight, CheckCircle2, AlertTriangle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui/primitives'
import { Select } from '@/components/ui/form'
import {
  parseCsv,
  parseExcel,
  inferMapping,
  applyMapping,
  detectDuplicates,
  type ParsedSheet,
  type FieldMapping,
  type MappedRow,
  type DuplicateAction,
  type ExistingRegistration,
  type RowDecision,
} from '@/lib/import'

type Step = 'upload' | 'map' | 'preview' | 'done'

const DB_FIELDS = [
  { value: 'full_name', label: 'Full Name (required)' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'organization', label: 'Organization' },
  { value: 'department', label: 'Department' },
  { value: 'course_position', label: 'Course / Position' },
]

export default function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const [eventId, setEventId] = useState<string | null>(null)
  const [step, setStep] = useState<Step>('upload')
  const [filename, setFilename] = useState('')
  const [sheet, setSheet] = useState<ParsedSheet | null>(null)
  const [mapping, setMapping] = useState<FieldMapping>({})
  const [rows, setRows] = useState<MappedRow[]>([])
  const [decisions, setDecisions] = useState<RowDecision[]>([])
  const [duplicateAction, setDuplicateAction] = useState<DuplicateAction>('skip')
  const [summary, setSummary] = useState<{ imported: number; updated: number; skipped: number; failed: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)

  useMemo(() => {
    params.then((p) => setEventId(p.id))
  }, [params])

  async function onFile(file: File) {
    setError(null)
    setFilename(file.name)
    try {
      let parsed: ParsedSheet
      if (/\.(csv|txt|tsv)$/i.test(file.name)) {
        parsed = parseCsv(await file.text())
      } else if (/\.(xlsx|xls)$/i.test(file.name)) {
        parsed = parseExcel(await file.arrayBuffer())
      } else {
        return setError('Unsupported file type. Use CSV, XLSX or XLS.')
      }
      if (!parsed.headers.length || !parsed.rows.length) {
        return setError('No rows found in file.')
      }
      setSheet(parsed)
      setMapping(inferMapping(parsed.headers))
      setStep('map')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not read the file')
    }
  }

  async function goPreview() {
    if (!eventId || !sheet) return
    setBusy(true)
    setError(null)
    const mapped = applyMapping(sheet, mapping)
    if (!mapped.some((r) => r.fullName && !r.errors.length)) {
      setBusy(false)
      return setError('No valid rows: map a column to "Full Name".')
    }
    // fetch existing registrations for this event (duplicate detection, email key)
    const supabase = createClient()
    const { data: existing } = await supabase
      .from('event_registrations')
      .select('id, participant_id, participants!inner(full_name, email)')
      .eq('event_id', eventId)
      .is('deleted_at', null)
    const existingRegs: ExistingRegistration[] = (existing ?? []).map((e) => ({
      participant_id: e.participant_id,
      full_name: (e.participants as unknown as { full_name: string }).full_name,
      email: (e.participants as unknown as { email: string | null }).email,
      registration_id: e.id,
    }))
    const preview = mapped.slice(0, 10)
    setRows(mapped)
    setDecisions(detectDuplicates(preview, existingRegs, duplicateAction))
    setStep('preview')
    setBusy(false)
  }

  async function confirm() {
    if (!eventId || !sheet) return
    setBusy(true)
    setError(null)
    const supabase = createClient()
    const { data: existing } = await supabase
      .from('event_registrations')
      .select('id, participant_id, participants!inner(full_name, email)')
      .eq('event_id', eventId)
      .is('deleted_at', null)
    const existingRegs: ExistingRegistration[] = (existing ?? []).map((e) => ({
      participant_id: e.participant_id,
      full_name: (e.participants as unknown as { full_name: string }).full_name,
      email: (e.participants as unknown as { email: string | null }).email,
      registration_id: e.id,
    }))
    const all = detectDuplicates(rows, existingRegs, duplicateAction)
    const decisionsByRow = new Map(all.map((d) => [d.rowNumber, d]))
    const payload = rows.map((r) => {
      const d = decisionsByRow.get(r.rowNumber)
      return {
        ...r,
        action: (d?.action === 'import' ? 'import' : d?.action === 'update' ? 'update' : 'skip') as 'import' | 'update' | 'skip',
        existingRegistrationId: d?.existingRegistrationId,
      }
    })

    const res = await fetch('/api/imports/commit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, filename, mapping, duplicate_action: duplicateAction, rows: payload }),
    })
    const json = (await res.json()) as unknown as { imported?: number; updated?: number; skipped?: number; failed?: number; error?: string }
    setBusy(false)
    if (!res.ok) return setError(json.error ?? 'Import failed')
    setSummary({ imported: json.imported ?? 0, updated: json.updated ?? 0, skipped: json.skipped ?? 0, failed: json.failed ?? 0 })
    setStep('done')
    router.refresh()
  }

  return (
    <>
      <PageHeader
        title="Import registrations"
        description="Upload a Google Forms / Excel / CSV export, map columns, review duplicates, then confirm."
      />

      {step === 'upload' ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Upload registration file: drag and drop a file here, or click to browse"
          onClick={() => fileRef.current?.click()}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && fileRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            const file = e.dataTransfer.files?.[0]
            if (file) onFile(file)
          }}
          className={`glass flex flex-col items-center gap-4 border-2 border-dashed p-10 text-center transition-colors ${
            dragging
              ? 'border-[var(--primary)] bg-[var(--primary)]/5'
              : 'border-[rgb(var(--border))]'
          }`}
        >
          <FileUp className={`h-10 w-10 ${dragging ? 'text-[var(--primary)]' : 'text-[var(--muted-foreground)]'}`} aria-hidden />
          <p className="font-medium">{dragging ? 'Drop the file here' : 'Drag & drop your file here'}</p>
          <p className="text-sm text-[var(--muted-foreground)]">
            …or click to browse. CSV, XLSX or XLS (e.g. a Google Forms export). The first sheet is read; headers become mappable columns.
          </p>
          <Button onClick={(e) => { e.stopPropagation(); fileRef.current?.click() }}>
            <FileUp className="h-4 w-4" aria-hidden /> Choose file
          </Button>
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.tsv,.txt,.xlsx,.xls"
            className="sr-only"
            id="import-file"
            onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
          />
        </div>
      ) : null}

      {step === 'map' && sheet ? (
        <div className="glass p-6">
          <h2 className="mb-1 font-semibold">Map columns — {filename}</h2>
          <p className="mb-4 text-sm text-[var(--muted-foreground)]">
            {sheet.rows.length} rows detected. Connect each uploaded column to a database field; unmapped columns are ignored.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {sheet.headers.map((h) => (
              <div key={h} className="flex items-center justify-between gap-3 rounded-xl border border-[rgb(var(--border))] p-3">
                <span className="min-w-0 truncate text-sm font-medium">{h}</span>
                <span aria-hidden className="text-[var(--muted-foreground)]">→</span>
                <Select
                  aria-label={`Database field for column ${h}`}
                  value={mapping[h] ?? ''}
                  onChange={(e) => setMapping({ ...mapping, [h]: e.target.value })}
                  className="max-w-[220px]"
                >
                  <option value="">— Ignore —</option>
                  {DB_FIELDS.map((f) => (
                    <option key={f.value} value={f.value}>
                      {f.label}
                    </option>
                  ))}
                  {/* any other target becomes a custom field key */}
                  {mapping[h] && !DB_FIELDS.some((f) => f.value === mapping[h]) ? (
                    <option value={mapping[h]}>{`Custom field: ${mapping[h]}`}</option>
                  ) : null}
                </Select>
              </div>
            ))}
          </div>
          <div className="mt-5 flex justify-end">
            <Button onClick={goPreview} disabled={busy}>
              Preview import <ArrowRight className="h-4 w-4" aria-hidden />
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'preview' ? (
        <div className="glass p-6">
          <h2 className="mb-1 font-semibold">Import preview</h2>
          <div className="my-4 flex flex-wrap items-center gap-3">
            <label htmlFor="dup-action" className="text-sm font-medium">
              Duplicate handling (matched by email):
            </label>
            <Select id="dup-action" value={duplicateAction} onChange={(e) => setDuplicateAction(e.target.value as DuplicateAction)} className="max-w-xs">
              <option value="skip">Skip duplicates</option>
              <option value="update">Update existing registration</option>
              <option value="new">Import as separate registration</option>
            </Select>
          </div>
          <div className="overflow-x-auto">
            <table className="data-table w-full min-w-[640px] text-sm">
              <thead>
                <tr>
                  <th scope="col">Row</th>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {decisions.map((d) => {
                  const r = rows.find((x) => x.rowNumber === d.rowNumber)
                  return (
                    <tr key={d.rowNumber}>
                      <td className="tabular-nums">{d.rowNumber}</td>
                      <td>{r?.fullName || <span className="text-[var(--danger)]">missing</span>}</td>
                      <td>{r?.email ?? '—'}</td>
                      <td>
                        {d.action === 'import' ? (
                          <span className="inline-flex items-center gap-1 text-[var(--success)]">
                            <CheckCircle2 className="h-4 w-4" aria-hidden /> Import
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--warning)]">
                            <AlertTriangle className="h-4 w-4" aria-hidden /> {d.action === 'update' ? 'Update existing' : 'Skip'} — {d.reason}
                          </span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-[var(--muted-foreground)]">Showing the first 10 rows of {rows.length}. Full per-row results are recorded in the import history.</p>
          {error ? (
            <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="mt-5 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setStep('map')}>
              Back to mapping
            </Button>
            <Button onClick={confirm} disabled={busy}>
              {busy ? 'Importing…' : `Confirm import (${rows.length} rows)`}
            </Button>
          </div>
        </div>
      ) : null}

      {step === 'done' && summary ? (
        <div className="glass p-8 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--success)]" aria-hidden />
          <h2 className="mt-3 font-semibold">Import complete</h2>
          <dl className="mx-auto mt-4 grid max-w-md grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl border border-[rgb(var(--border))] p-3">
              <dt className="text-[var(--muted-foreground)]">Imported</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.imported}</dd>
            </div>
            <div className="rounded-xl border border-[rgb(var(--border))] p-3">
              <dt className="text-[var(--muted-foreground)]">Updated</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.updated}</dd>
            </div>
            <div className="rounded-xl border border-[rgb(var(--border))] p-3">
              <dt className="text-[var(--muted-foreground)]">Skipped</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.skipped}</dd>
            </div>
            <div className="rounded-xl border border-[rgb(var(--border))] p-3">
              <dt className="text-[var(--muted-foreground)]">Failed</dt>
              <dd className="text-xl font-semibold tabular-nums">{summary.failed}</dd>
            </div>
          </dl>
          <div className="mt-6 flex justify-center gap-2">
            <Button variant="secondary" onClick={() => { setStep('upload'); setSheet(null); setSummary(null) }}>
              Import another file
            </Button>
            <Button onClick={() => router.push(`/events/${eventId}/tickets`)}>Go to tickets</Button>
          </div>
        </div>
      ) : null}
    </>
  )
}
