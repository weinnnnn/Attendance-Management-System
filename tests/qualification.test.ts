import { describe, it, expect } from 'vitest'
import { evaluateQualification } from '@/lib/qualification'

const rules = { minAttendancePct: 80, minAttendanceMinutes: 240, requiredSessions: 0, expectedMinutes: 480 }

describe('evaluateQualification — prompt §14 examples', () => {
  it('ITSO 2026: 80% requirement met exactly', () => {
    const r = evaluateQualification({ accumulatedMinutes: 384, completedSessions: 1, hasConflicts: false }, rules)
    expect(r.status).toBe('qualified')
    expect(r.attendancePct).toBe(80)
  })

  it('Leadership Seminar 75%: met with own rules', () => {
    const r = evaluateQualification(
      { accumulatedMinutes: 360, completedSessions: 1, hasConflicts: false },
      { ...rules, minAttendancePct: 75, minAttendanceMinutes: 0 }
    )
    expect(r.status).toBe('qualified')
  })

  it('Technical Workshop 90%: below threshold does not qualify', () => {
    const r = evaluateQualification(
      { accumulatedMinutes: 400, completedSessions: 2, hasConflicts: false },
      { ...rules, minAttendancePct: 90 }
    )
    expect(r.status).not.toBe('qualified')
    expect(r.attendancePct).toBeCloseTo(83.33, 1)
  })

  it('zero attendance → no_attendance', () => {
    const r = evaluateQualification({ accumulatedMinutes: 0, completedSessions: 0, hasConflicts: false }, rules)
    expect(r.status).toBe('no_attendance')
    expect(r.attendancePct).toBe(0)
  })

  it('percentage capped at 100', () => {
    const r = evaluateQualification({ accumulatedMinutes: 600, completedSessions: 2, hasConflicts: false }, rules)
    expect(r.status).toBe('qualified')
    expect(r.attendancePct).toBe(100)
  })

  it('required sessions enforced when configured', () => {
    const r = evaluateQualification(
      { accumulatedMinutes: 400, completedSessions: 1, hasConflicts: false },
      { ...rules, requiredSessions: 2 }
    )
    expect(r.status).not.toBe('qualified')
    expect(r.reason).toContain('complete sessions')
  })

  it('minimum minutes requirement enforced independently of percentage', () => {
    const r = evaluateQualification(
      { accumulatedMinutes: 400, completedSessions: 1, hasConflicts: false },
      { ...rules, minAttendancePct: 50, minAttendanceMinutes: 420 }
    )
    expect(r.status).not.toBe('qualified')
    expect(r.reason).toContain('420-minute')
  })

  it('conflicts force manual review regardless of totals', () => {
    const r = evaluateQualification({ accumulatedMinutes: 480, completedSessions: 2, hasConflicts: true }, rules)
    expect(r.status).toBe('requires_manual_review')
  })

  it('partial attendance classification around half the threshold', () => {
    const above = evaluateQualification({ accumulatedMinutes: 200, completedSessions: 1, hasConflicts: false }, rules)
    const below = evaluateQualification({ accumulatedMinutes: 100, completedSessions: 1, hasConflicts: false }, rules)
    expect(above.status).toBe('partially_attended')
    expect(below.status).toBe('insufficient_attendance')
  })
})
