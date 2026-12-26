'use client'

import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Wrench } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, StatCard, Badge } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { computeAttendance, formatDuration, type ScanPoint } from '@/lib/attendance'
import { fmtDateTime } from '@/lib/utils'

interface RegRow {
  id: string
  registration_number: string
  current_state: string
  accumulated_minutes: number
  participants: { full_name: string; email: string | null } | null
  attendance_logs: { id: string; scan_type: string; scanned_at: string; sync_status: string; source: string; volunteer_id: string | null }[]
}

/**
 * Live attendance monitor: per-registration session timeline, offline sync
 * conflicts and audited manual corrections.
 */
export default function AttendancePage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [rows, setRows] = useState<RegRow[]>([])
  const [filter, setFilter] = useState<'all' | 'conflict' | 'timed_in'>('all')
  const [selected, setSelected] = useState<RegRow | null>(null)
  const [correctOpen, setCorrectOpen] = useState(false)
  const [correctForm, setCorrectForm] = useState({
    correction_type: 'add_scan' as 'add_scan' | 'void_scan' | 'change_type' | 'change_time',
    scan_type: 'time_in' as 'time_in' | 'time_out',
    scanned_at: '',
    original_log_id: '',
    reason: '',
  })
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      await load(p.id)
    })
  }, [params])

  async function load(id: string) {
    const supabase = createClient()
    const { data } = await supabase
      .from('event_registrations')
      .select('id, registration_number, current_state, accumulated_minutes, participants(full_name, email), attendance_logs(id, scan_type, scanned_at, sync_status, source, volunteer_id)')
      .eq('event_id', id)
      .is('deleted_at', null)
      .order('seq')
      .limit(2000)
    setRows((data ?? []) as unknown as RegRow[])
  }

  const stats = useMemo(() => {
    const logs = rows.flatMap((r) => r.attendance_logs ?? [])
    return {
      totalScans: logs.length,
      conflicts: logs.filter((l) => l.sync_status === 'conflict').length,
      timedIn: rows.filter((r) => r.current_state === 'timed_in').length,
      noShow: rows.filter((r) => r.current_state === 'not_arrived').length,
    }
  }, [rows])

  const filtered = rows.filter((r) => {
    if (filter === 'conflict') return (r.attendance_logs ?? []).some((l) => l.sync_status === 'conflict')
    if (filter === 'timed_in') return r.current_state === 'timed_in'
    return true
  })

  async function submitCorrection() {
    if (!selected) return
    setError(null)
    if (!correctForm.reason.trim()) return setError('A reason is required for every correction.')
    const res = await fetch('/api/attendance/correct', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        registration_id: selected.id,
        original_log_id: correctForm.original_log_id || undefined,
        correction_type: correctForm.correction_type,
        corrected_value: {
          ...(correctForm.correction_type !== 'void_scan' ? { scan_type: correctForm.scan_type } : {}),
          ...(correctForm.scanned_at ? { scanned_at: new Date(correctForm.scanned_at).toISOString() } : {}),
        },
        reason: correctForm.reason,
      }),
    })
    const json = (await res.json()) as { error?: string }
    if (!res.ok) return setError(json.error ?? 'Correction failed')
    setMessage('Correction recorded with audit trail. Attendance totals recomputed on next scan/evaluation.')
    setCorrectOpen(false)
    if (eventId) await load(eventId)
  }

  return (
    <>
      <PageHeader
        title="Attendance monitor"
        description="Live time-in/time-out state, offline sync conflicts and manual corrections (always audited)."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Total scans" value={stats.totalScans} />
        <StatCard label="Currently timed in" value={stats.timedIn} tone="success" />
        <StatCard label="Sync conflicts" value={stats.conflicts} tone={stats.conflicts ? 'warning' : 'default'} />
        <StatCard label="Not arrived" value={stats.noShow} />
      </div>

      {message ? <p role="status" className="glass mt-4 p-3 text-sm">{message}</p> : null}

      <div className="mt-6 flex flex-wrap gap-2">
        {(['all', 'conflict', 'timed_in'] as const).map((f) => (
          <Button key={f} variant={filter === f ? 'primary' : 'secondary'} size="sm" onClick={() => setFilter(f)}>
            {f === 'all' ? 'All participants' : f === 'conflict' ? 'Conflicts only' : 'Currently timed in'}
          </Button>
        ))}
      </div>

      <div className="glass mt-3 overflow-x-auto p-0">
        <table className="data-table w-full min-w-[720px] text-sm">
          <thead>
            <tr>
              <th scope="col">Reg. no.</th><th scope="col">Participant</th><th scope="col">State</th>
              <th scope="col">Accumulated</th><th scope="col">Scans</th><th scope="col">Flags</th><th scope="col">Actions</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const conflicts = (r.attendance_logs ?? []).filter((l) => l.sync_status === 'conflict')
              const totals = computeAttendance((r.attendance_logs ?? []) as unknown as ScanPoint[])
              return (
                <tr key={r.id}>
                  <td className="font-mono text-xs">{r.registration_number}</td>
                  <td className="font-medium">{r.participants?.full_name ?? '—'}</td>
                  <td>
                    <Badge tone={r.current_state === 'timed_in' ? 'success' : r.current_state === 'timed_out' ? 'default' : 'info'}>
                      {r.current_state.replace('_', ' ')}
                    </Badge>
                  </td>
                  <td className="tabular-nums">{formatDuration(r.accumulated_minutes)}{totals.hasOpenSession ? ' (open session excluded)' : ''}</td>
                  <td className="tabular-nums">{(r.attendance_logs ?? []).length}</td>
                  <td>
                    {conflicts.length ? (
                      <Badge tone="danger"><AlertTriangle className="mr-1 inline h-3 w-3" aria-hidden />{conflicts.length} conflict{conflicts.length > 1 ? 's' : ''}</Badge>
                    ) : null}
                  </td>
                  <td>
                    <Button variant="secondary" size="sm" onClick={() => { setSelected(r); setCorrectOpen(true) }}>
                      <Wrench className="h-3.5 w-3.5" aria-hidden /> Correct
                    </Button>
                  </td>
                </tr>
              )
            })}
            {filtered.length === 0 ? (
              <tr><td colSpan={7} className="p-8 text-center text-[var(--muted-foreground)]">No participants match this filter.</td></tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <Dialog open={correctOpen} onClose={() => setCorrectOpen(false)} title={`Correct attendance — ${selected?.participants?.full_name ?? ''}`}>
        {selected ? (
          <div className="space-y-4">
            <div className="max-h-40 overflow-y-auto rounded-xl border border-[rgb(var(--border))] p-3 text-xs">
              {(selected.attendance_logs ?? []).length === 0 ? (
                <p className="text-[var(--muted-foreground)]">No scans recorded.</p>
              ) : (
                (selected.attendance_logs ?? []).map((l) => (
                  <p key={l.id}>
                    <span className="font-mono">{fmtDateTime(l.scanned_at)}</span> — {l.scan_type} ({l.sync_status}, {l.source})
                  </p>
                ))
              )}
            </div>
            <label className="block text-sm font-medium" htmlFor="corr-type">Correction type</label>
            <Select id="corr-type" value={correctForm.correction_type} onChange={(e) => setCorrectForm({ ...correctForm, correction_type: e.target.value as 'add_scan' })}>
              <option value="add_scan">Add a scan (e.g. missed time-out)</option>
              <option value="void_scan">Void a scan</option>
              <option value="change_type">Change scan type</option>
              <option value="change_time">Change scan time</option>
            </Select>
            {correctForm.correction_type !== 'add_scan' ? (
              <label className="block text-sm">
                <span className="font-medium">Original scan ID</span>
                <Input
                  value={correctForm.original_log_id}
                  onChange={(e) => setCorrectForm({ ...correctForm, original_log_id: e.target.value })}
                  placeholder="Paste the scan ID from the list above"
                  className="mt-1"
                />
              </label>
            ) : null}
            {correctForm.correction_type !== 'void_scan' ? (
              <div className="grid grid-cols-2 gap-3">
                <label className="block text-sm">
                  <span className="font-medium">Scan type</span>
                  <Select className="mt-1" value={correctForm.scan_type} onChange={(e) => setCorrectForm({ ...correctForm, scan_type: e.target.value as 'time_in' })}>
                    <option value="time_in">Time in</option>
                    <option value="time_out">Time out</option>
                  </Select>
                </label>
                <label className="block text-sm">
                  <span className="font-medium">Time</span>
                  <Input type="datetime-local" className="mt-1" value={correctForm.scanned_at} onChange={(e) => setCorrectForm({ ...correctForm, scanned_at: e.target.value })} />
                </label>
              </div>
            ) : null}
            <label className="block text-sm">
              <span className="font-medium">Reason (required, recorded in audit log)</span>
              <Input className="mt-1" value={correctForm.reason} onChange={(e) => setCorrectForm({ ...correctForm, reason: e.target.value })} />
            </label>
            {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setCorrectOpen(false)}>Cancel</Button>
              <Button onClick={submitCorrection}>Apply correction</Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  )
}
