/**
 * Qualification rules — pure functions (unit-tested). Mirrors the SQL logic in
 * evaluate_registrations() so the UI can preview results before running it.
 */

export type QualificationStatus =
  | 'qualified'
  | 'partially_attended'
  | 'insufficient_attendance'
  | 'no_attendance'
  | 'pending_evaluation'
  | 'requires_manual_review'

export interface QualificationRules {
  minAttendancePct: number
  minAttendanceMinutes: number
  requiredSessions: number // 0 = not required
  expectedMinutes: number
}

export interface QualificationInput {
  accumulatedMinutes: number
  completedSessions: number
  hasConflicts: boolean
}

export interface QualificationResult {
  status: QualificationStatus
  attendancePct: number
  reason: string
}

export function evaluateQualification(
  input: QualificationInput,
  rules: QualificationRules
): QualificationResult {
  const expected = rules.expectedMinutes > 0 ? rules.expectedMinutes : 480
  const pct = Math.min(100, (input.accumulatedMinutes / expected) * 100)

  if (input.hasConflicts) {
    return {
      status: 'requires_manual_review',
      attendancePct: round2(pct),
      reason: 'Attendance has unresolved offline sync conflicts — resolve before evaluating',
    }
  }
  if (input.accumulatedMinutes === 0) {
    return { status: 'no_attendance', attendancePct: 0, reason: 'No attendance recorded' }
  }

  const pctMet = pct >= rules.minAttendancePct
  const minutesMet = input.accumulatedMinutes >= rules.minAttendanceMinutes
  const sessionsMet = rules.requiredSessions === 0 || input.completedSessions >= rules.requiredSessions

  if (pctMet && minutesMet && sessionsMet) {
    return {
      status: 'qualified',
      attendancePct: round2(pct),
      reason: `Met ${rules.minAttendancePct}% requirement (${input.accumulatedMinutes} of ${expected} expected minutes)`,
    }
  }

  const unmet: string[] = []
  if (!pctMet) unmet.push(`attendance below ${rules.minAttendancePct}%`)
  if (!minutesMet) unmet.push(`below ${rules.minAttendanceMinutes}-minute requirement`)
  if (!sessionsMet) unmet.push(`fewer than ${rules.requiredSessions} complete sessions`)

  return {
    status: pct >= rules.minAttendancePct * 0.5 ? 'partially_attended' : 'insufficient_attendance',
    attendancePct: round2(pct),
    reason: `Did not qualify: ${unmet.join('; ')}`,
  }
}

const round2 = (n: number) => Math.round(n * 100) / 100
