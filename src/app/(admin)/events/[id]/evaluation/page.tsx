'use client'

import { useEffect, useMemo, useState } from 'react'
import { PlayCircle } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, StatCard, Field, Badge } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'

interface EvalRow {
  id: string
  status: string
  attendance_minutes: number
  expected_minutes: number
  attendance_pct: number
  reason: string | null
  overridden: boolean
  registration_id: string
  event_registrations: {
    registration_number: string
    participants: { full_name: string } | null
  } | null
}

const statusTone: Record<string, 'success' | 'warning' | 'danger' | 'default' | 'info'> = {
  qualified: 'success',
  partially_attended: 'warning',
  insufficient_attendance: 'danger',
  no_attendance: 'default',
  pending_evaluation: 'info',
  requires_manual_review: 'danger',
}

export default function EvaluationPage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [rules, setRules] = useState({ min_attendance_pct: 80, min_attendance_minutes: 0, required_sessions: 0, grace_minutes: 0, scan_cooldown_seconds: 20 })
  const [rows, setRows] = useState<EvalRow[]>([])
  const [running, setRunning] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: event } = await supabase.from('events').select('min_attendance_pct, min_attendance_minutes, required_sessions, grace_minutes, scan_cooldown_seconds').eq('id', p.id).single()
      if (event) setRules(event)
      await loadEvals(p.id)
    })
  }, [params])

  async function loadEvals(id: string) {
    const supabase = createClient()
    const { data } = await supabase
      .from('attendance_evaluations')
      .select('id, status, attendance_minutes, expected_minutes, attendance_pct, reason, overridden, registration_id, event_registrations(registration_number, participants(full_name))')
      .eq('event_id', id)
      .order('attendance_pct', { ascending: false })
    setRows((data ?? []) as unknown as EvalRow[])
  }

  async function saveRules() {
    if (!eventId) return
    setSaving(true)
    setError(null)
    const supabase = createClient()
    const { error } = await supabase.from('events').update(rules).eq('id', eventId)
    setSaving(false)
    if (error) setError(error.message)
    else setMessage('Attendance rules saved.')
  }

  async function runEvaluation() {
    if (!eventId) return
    await saveRules()
    setRunning(true)
    setError(null)
    const supabase = createClient()
    const { data, error } = await supabase.rpc('evaluate_registrations', { p_event: eventId })
    setRunning(false)
    if (error) return setError(error.message)
    setMessage(`Evaluated ${data} registrations against the configured rules.`)
    await loadEvals(eventId)
  }

  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1
    return c
  }, [rows])

  return (
    <>
      <PageHeader
        title="Attendance evaluation"
        description="Configure qualification rules, run the evaluation, and review results."
        actions={
          <Button onClick={runEvaluation} disabled={running}>
            <PlayCircle className="h-4 w-4" aria-hidden /> {running ? 'Evaluating…' : 'Run evaluation'}
          </Button>
        }
      />

      {message ? <p role="status" className="glass mb-4 p-3 text-sm">{message}</p> : null}
      {error ? <p role="alert" className="mb-4 text-sm text-[var(--danger)]">{error}</p> : null}

      <div className="glass p-6">
        <h2 className="mb-4 font-semibold">Qualification rules</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Minimum attendance (%)" htmlFor="pct"><Input id="pct" type="number" min={0} max={100} value={rules.min_attendance_pct} onChange={(e) => setRules({ ...rules, min_attendance_pct: +e.target.value })} /></Field>
          <Field label="Minimum duration (minutes)" htmlFor="min"><Input id="min" type="number" min={0} value={rules.min_attendance_minutes} onChange={(e) => setRules({ ...rules, min_attendance_minutes: +e.target.value })} /></Field>
          <Field label="Required complete sessions (0 = none)" htmlFor="sess"><Input id="sess" type="number" min={0} value={rules.required_sessions} onChange={(e) => setRules({ ...rules, required_sessions: +e.target.value })} /></Field>
          <Field label="Grace period (minutes)" htmlFor="grace"><Input id="grace" type="number" min={0} value={rules.grace_minutes} onChange={(e) => setRules({ ...rules, grace_minutes: +e.target.value })} /></Field>
          <Field label="Scan cooldown (seconds)" htmlFor="cd"><Input id="cd" type="number" min={0} max={600} value={rules.scan_cooldown_seconds} onChange={(e) => setRules({ ...rules, scan_cooldown_seconds: +e.target.value })} /></Field>
          <div className="flex items-end"><Button variant="secondary" onClick={saveRules} disabled={saving}>{saving ? 'Saving…' : 'Save rules'}</Button></div>
        </div>
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          Expected event duration is derived from the event start/end times in the event timezone (Asia/Manila default). Percentage is capped at 100%.
        </p>
      </div>

      {rows.length ? (
        <div className="mt-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Qualified" value={counts.qualified ?? 0} tone="success" />
            <StatCard label="Partial / insufficient" value={(counts.partially_attended ?? 0) + (counts.insufficient_attendance ?? 0)} tone="warning" />
            <StatCard label="No attendance" value={counts.no_attendance ?? 0} />
            <StatCard label="Manual review" value={counts.requires_manual_review ?? 0} tone={counts.requires_manual_review ? 'danger' : 'default'} />
          </div>
          <div className="glass mt-4 overflow-x-auto p-0">
            <table className="data-table w-full min-w-[700px] text-sm">
              <thead>
                <tr>
                  <th scope="col">Reg. no.</th><th scope="col">Participant</th><th scope="col">Status</th>
                  <th scope="col">Attendance</th><th scope="col">Pct</th><th scope="col">Reason</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono text-xs">{r.event_registrations?.registration_number}</td>
                    <td className="font-medium">{r.event_registrations?.participants?.full_name ?? '—'}</td>
                    <td>
                      <Badge tone={statusTone[r.status] ?? 'default'}>{r.status.replace(/_/g, ' ')}{r.overridden ? ' (overridden)' : ''}</Badge>
                    </td>
                    <td className="tabular-nums">{r.attendance_minutes} / {r.expected_minutes} min</td>
                    <td className="tabular-nums">{r.attendance_pct}%</td>
                    <td className="text-[var(--muted-foreground)]">{r.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p className="glass mt-6 p-8 text-center text-sm text-[var(--muted-foreground)]">
          No evaluation results yet — run the evaluation after attendance has been recorded.
        </p>
      )}
    </>
  )
}
