/**
 * Pure attendance math — shared by the app and the unit-test suite.
 * All timestamps are ISO-8601 strings; durations are whole minutes.
 */

export interface ScanPoint {
  scan_type: 'time_in' | 'time_out'
  scanned_at: string
  sync_status: 'confirmed' | 'pending' | 'conflict' | 'rejected'
}

export interface Session {
  session_number: number
  time_in: string
  time_out: string | null
  duration_minutes: number | null
}

export interface AttendanceTotals {
  sessions: Session[]
  completedSessions: number
  accumulatedMinutes: number
  awayMinutes: number
  firstTimeIn: string | null
  finalTimeOut: string | null
  currentState: 'not_arrived' | 'timed_in' | 'timed_out'
  /** True when the ledger ends on an unresolved time_in (excluded from totals). */
  hasOpenSession: boolean
}

const MIN = 60_000

/** Pair confirmed time_in/time_out scans into sessions; unresolved trailing IN is excluded from totals. */
export function computeAttendance(logs: ScanPoint[]): AttendanceTotals {
  const confirmed = logs
    .filter((l) => l.sync_status === 'confirmed')
    .sort((a, b) => +new Date(a.scanned_at) - +new Date(b.scanned_at))

  const sessions: Session[] = []
  let openIn: string | null = null
  let total = 0
  let away = 0
  let lastOut: string | null = null
  let first: string | null = null
  let final: string | null = null
  let n = 0

  for (const log of confirmed) {
    if (log.scan_type === 'time_in') {
      if (openIn === null) {
        openIn = log.scanned_at
        sessions.push({ session_number: ++n, time_in: openIn, time_out: null, duration_minutes: null })
      }
    } else if (openIn !== null) {
      const dur = Math.max(0, Math.floor((+new Date(log.scanned_at) - +new Date(openIn)) / MIN))
      const s = sessions.find((x) => x.time_in === openIn)!
      s.time_out = log.scanned_at
      s.duration_minutes = dur
      total += dur
      away += lastOut ? Math.max(0, Math.floor((+new Date(openIn) - +new Date(lastOut)) / MIN)) : 0
      first ??= openIn
      final = log.scanned_at
      lastOut = log.scanned_at
      openIn = null
    }
  }

  return {
    sessions,
    completedSessions: sessions.filter((s) => s.time_out !== null).length,
    accumulatedMinutes: total,
    awayMinutes: away,
    firstTimeIn: first,
    finalTimeOut: final,
    currentState: openIn !== null ? 'timed_in' : total > 0 || lastOut ? 'timed_out' : 'not_arrived',
    hasOpenSession: openIn !== null,
  }
}

/** The authoritative next transition given the current arrival state. */
export function nextScanType(currentState: 'not_arrived' | 'timed_in' | 'timed_out'): 'time_in' | 'time_out' {
  return currentState === 'timed_in' ? 'time_out' : 'time_in'
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (h === 0) return `${m} min`
  return m === 0 ? `${h} hr` : `${h} hr, ${m} min`
}
