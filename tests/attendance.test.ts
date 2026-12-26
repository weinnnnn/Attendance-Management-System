import { describe, it, expect } from 'vitest'
import { computeAttendance, nextScanType, formatDuration, type ScanPoint } from '@/lib/attendance'

const scan = (scan_type: 'time_in' | 'time_out', at: string, sync_status: ScanPoint['sync_status'] = 'confirmed'): ScanPoint => ({
  scan_type,
  scanned_at: at,
  sync_status,
})

// 2026-03-01, Asia/Manila — ISO strings are UTC-based; pairing math is tz-agnostic
const day = '2026-03-01T'

describe('computeAttendance — alternating sessions (spec example §10)', () => {
  // Spec example: IN 8:00 OUT 10:00, IN 10:30 OUT 12:00, IN 13:00 OUT 15:00
  const logs: ScanPoint[] = [
    scan('time_in', day + '00:00:00Z'),  // 8:00 AM Manila (UTC+8)
    scan('time_out', day + '02:00:00Z'), // 10:00 AM
    scan('time_in', day + '02:30:00Z'),  // 10:30 AM
    scan('time_out', day + '04:00:00Z'), // 12:00 PM
    scan('time_in', day + '05:00:00Z'),  // 1:00 PM
    scan('time_out', day + '07:00:00Z'), // 3:00 PM
  ]

  it('produces three complete sessions totalling 5.5 hours', () => {
    const t = computeAttendance(logs)
    expect(t.sessions).toHaveLength(3)
    expect(t.completedSessions).toBe(3)
    expect(t.accumulatedMinutes).toBe(120 + 90 + 120)
    expect(t.accumulatedMinutes).toBe(330) // 5.5 hours
  })

  it('computes time outside the event as 1.5 hours (spec example)', () => {
    const t = computeAttendance(logs)
    // away = 10:00→10:30 (30) + 12:00→13:00 (60) = 90 min
    expect(t.awayMinutes).toBe(90)
  })

  it('sets first time-in and final time-out', () => {
    const t = computeAttendance(logs)
    expect(t.firstTimeIn).toBe(day + '00:00:00Z')
    expect(t.finalTimeOut).toBe(day + '07:00:00Z')
    expect(t.currentState).toBe('timed_out')
  })

  it('formats the spec total as 5 hr, 30 min', () => {
    expect(formatDuration(330)).toBe('5 hr, 30 min')
  })
})

describe('computeAttendance — unresolved trailing time-in is excluded from totals', () => {
  const logs: ScanPoint[] = [
    scan('time_in', day + '00:00:00Z'),
    scan('time_out', day + '01:00:00Z'),
    scan('time_in', day + '02:00:00Z'), // never timed out
  ]
  it('keeps the open session but does not count it', () => {
    const t = computeAttendance(logs)
    expect(t.completedSessions).toBe(1)
    expect(t.accumulatedMinutes).toBe(60)
    expect(t.hasOpenSession).toBe(true)
    expect(t.currentState).toBe('timed_in')
    expect(t.sessions[1].time_out).toBeNull()
    expect(t.sessions[1].duration_minutes).toBeNull()
  })
})

describe('computeAttendance — concurrency guards', () => {
  it('ignores a duplicate time-in (double scan of the same state)', () => {
    const t = computeAttendance([
      scan('time_in', day + '00:00:00Z'),
      scan('time_in', day + '00:01:00Z'),
      scan('time_out', day + '01:00:00Z'),
    ])
    expect(t.sessions).toHaveLength(1)
    expect(t.accumulatedMinutes).toBe(60)
  })

  it('ignores a time-out without an open session', () => {
    const t = computeAttendance([
      scan('time_out', day + '01:00:00Z'),
      scan('time_in', day + '02:00:00Z'),
      scan('time_out', day + '03:00:00Z'),
    ])
    expect(t.accumulatedMinutes).toBe(60)
  })
})

describe('computeAttendance — offline rows are handled by sync status', () => {
  it('excludes pending and rejected rows from confirmed totals', () => {
    const t = computeAttendance([
      scan('time_in', day + '00:00:00Z', 'pending'),
      scan('time_in', day + '01:00:00Z'),
      scan('time_out', day + '02:00:00Z'),
    ])
    expect(t.accumulatedMinutes).toBe(60)
  })

  it('excludes conflict rows from totals (flagged for review instead)', () => {
    const t = computeAttendance([
      scan('time_in', day + '00:00:00Z'),
      scan('time_out', day + '01:00:00Z'),
      scan('time_out', day + '01:30:00Z', 'conflict'),
    ])
    expect(t.accumulatedMinutes).toBe(60)
    expect(t.sessions).toHaveLength(1)
  })
})

describe('computeAttendance — overnight events', () => {
  it('pairs sessions across midnight correctly', () => {
    const t = computeAttendance([
      scan('time_in', '2026-03-01T16:00:00Z'), // midnight Manila
      scan('time_out', '2026-03-01T20:00:00Z'), // 4:00 AM Manila next day
    ])
    expect(t.accumulatedMinutes).toBe(240)
    expect(t.currentState).toBe('timed_out')
  })
})

describe('nextScanType', () => {
  it('alternates per current state', () => {
    expect(nextScanType('not_arrived')).toBe('time_in')
    expect(nextScanType('timed_out')).toBe('time_in')
    expect(nextScanType('timed_in')).toBe('time_out')
  })
})
