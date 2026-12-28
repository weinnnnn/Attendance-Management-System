'use client'

import { useEffect, useState } from 'react'
import { Download, Filter } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/ui/primitives'
import { Button } from '@/components/ui/button'
import { Input, Select } from '@/components/ui/form'

type ExportKind = 'participants' | 'attendance' | 'evaluations' | 'volunteers'

const KINDS: { value: ExportKind; label: string; description: string }[] = [
  { value: 'participants', label: 'Participants', description: 'Registration directory with statuses and attendance totals' },
  { value: 'attendance', label: 'Attendance sessions', description: 'Per-participant time-in/time-out intervals and durations' },
  { value: 'evaluations', label: 'Qualification results', description: 'Attendance percentage and qualification status' },
  { value: 'volunteers', label: 'Volunteer activity', description: 'Per-volunteer scans, conflicts and last activity (counts need operational context — not a performance score)' },
]

/** Which filters apply per report. */
const FILTERS: Record<ExportKind, { from?: boolean; to?: boolean; participant?: boolean; status?: boolean }> = {
  participants: { participant: true },
  attendance: { from: true, to: true, participant: true },
  evaluations: { participant: true, status: true },
  volunteers: {},
}

const QUALIFICATION_STATUSES = ['qualified', 'partially_qualified', 'not_qualified', 'overridden']

export default function ReportsPage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [eventSlug, setEventSlug] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [participant, setParticipant] = useState('')
  const [status, setStatus] = useState('')

  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: event } = await supabase.from('events').select('slug').eq('id', p.id).single()
      setEventSlug(event?.slug ?? '')
    })
  }, [params])

  function exportUrl(kind: ExportKind, format: 'csv' | 'xlsx' | 'pdf') {
    const sp = new URLSearchParams({ event_id: eventId ?? '', format })
    const f = FILTERS[kind]
    if (f.from && from) sp.set('from', from)
    if (f.to && to) sp.set('to', to)
    if (f.participant && participant.trim()) sp.set('participant', participant.trim())
    if (f.status && status) sp.set('status', status)
    return `/api/exports/${kind}?${sp.toString()}`
  }

  const anyFilter = from || to || participant.trim() || status

  return (
    <>
      <PageHeader
        title="Reports & exports"
        description="CSV, Excel and PDF. Exports respect your access permissions (RLS) and sanitize cells against spreadsheet formula injection."
      />

      {/* ---- shared filters ---- */}
      <div className="glass mb-4 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex items-center gap-2 text-sm font-medium">
          <Filter className="h-4 w-4" aria-hidden /> Filters
        </div>
        <label className="block text-sm">
          <span className="text-[var(--muted-foreground)]">From (attendance date)</span>
          <Input type="date" className="mt-1" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="text-[var(--muted-foreground)]">To (attendance date)</span>
          <Input type="date" className="mt-1" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="text-[var(--muted-foreground)]">Participant name contains</span>
          <Input className="mt-1" placeholder="e.g. Dela Cruz" value={participant} onChange={(e) => setParticipant(e.target.value)} />
        </label>
        <label className="block text-sm lg:col-start-2">
          <span className="text-[var(--muted-foreground)]">Qualification status (evaluations)</span>
          <Select className="mt-1" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">All statuses</option>
            {QUALIFICATION_STATUSES.map((s) => (
              <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
            ))}
          </Select>
        </label>
        {anyFilter ? (
          <div className="flex items-end lg:col-start-3">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => { setFrom(''); setTo(''); setParticipant(''); setStatus('') }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
        <p className="text-xs text-[var(--muted-foreground)] lg:col-span-4">
          Date range applies to Attendance; participant search applies to Participants, Attendance and Evaluations;
          qualification status applies to Evaluations. Volunteer activity is always complete.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {KINDS.map((k) => {
          const f = FILTERS[k.value]
          const active: string[] = []
          if (f.from && from) active.push('date range')
          if (f.participant && participant.trim()) active.push('participant')
          if (f.status && status) active.push('status')
          return (
            <div key={k.value} className="glass p-5">
              <h2 className="font-semibold">{k.label}</h2>
              <p className="mt-1 text-sm text-[var(--muted-foreground)]">{k.description}</p>
              {active.length ? (
                <p className="mt-2 text-xs font-medium text-[var(--primary)]">Filtered: {active.join(' + ')}</p>
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                  <a
                    key={fmt}
                    href={exportUrl(k.value, fmt)}
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-4 text-sm font-medium hover:bg-[rgb(var(--surface))]"
                  >
                    <Download className="h-4 w-4" aria-hidden /> {fmt.toUpperCase()}
                  </a>
                ))}
              </div>
            </div>
          )
        })}
      </div>
      <p className="mt-6 text-xs text-[var(--muted-foreground)]">
        Scanner URL for this event: <code>/registration/{eventSlug}</code> — share with volunteers only.
      </p>
    </>
  )
}
