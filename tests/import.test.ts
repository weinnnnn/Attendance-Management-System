import { describe, it, expect } from 'vitest'
import {
  parseCsv,
  inferMapping,
  applyMapping,
  detectDuplicates,
  sanitizeCell,
  type ExistingRegistration,
} from '@/lib/import'

const GOOGLE_FORMS_CSV = `Timestamp,Full Name,Email Address,Contact Number,Organization,Course and Year
2026/01/05 9:14 am,Juan Dela Cruz,juan@example.com,09171234567,ACME Corp,BSIT 3
2026/01/05 9:20 am,Maria Santos,maria@example.com,09181234567,ACME Corp,BSCS 2
2026/01/06 1:41 pm,Pedro Reyes,not-an-email,09191234567,Globex,BSBA 1`

describe('parseCsv', () => {
  it('parses Google Forms exports with headers', () => {
    const sheet = parseCsv(GOOGLE_FORMS_CSV)
    expect(sheet.headers).toContain('Full Name')
    expect(sheet.rows).toHaveLength(3)
    expect(sheet.rows[0]['Email Address']).toBe('juan@example.com')
  })
})

describe('inferMapping — different forms must not assume fixed structures', () => {
  it('maps common Google Forms column names automatically', () => {
    const m = inferMapping(['Timestamp', 'Full Name', 'Email Address', 'Contact Number', 'Organization', 'Course and Year'])
    expect(m['Full Name']).toBe('full_name')
    expect(m['Email Address']).toBe('email')
    expect(m['Contact Number']).toBe('phone')
    expect(m['Organization']).toBe('organization')
    expect(m['Course and Year']).toBe('course_position')
    expect(m['Timestamp']).toBe('') // unmapped → ignored
  })

  it('maps alternative naming (case/spacing variants)', () => {
    const m = inferMapping(['NAME', 'E-mail', 'Cellphone', 'Company'])
    expect(m['NAME']).toBe('full_name')
    expect(m['E-mail']).toBe('email')
    expect(m['Cellphone']).toBe('phone')
    expect(m['Company']).toBe('organization')
  })
})

describe('applyMapping — validation', () => {
  const sheet = parseCsv(GOOGLE_FORMS_CSV)
  const rows = applyMapping(sheet, inferMapping(sheet.headers))

  it('extracts mapped values and custom data', () => {
    expect(rows[0].fullName).toBe('Juan Dela Cruz')
    expect(rows[0].email).toBe('juan@example.com')
    expect(rows[0].coursePosition).toBe('BSIT 3')
  })

  it('flags missing full names and invalid emails without dropping the row silently', () => {
    expect(rows[2].errors).toContain('Invalid email format')
    expect(rows[2].email).toBeNull()
    const missingName = applyMapping({ headers: ['A'], rows: [{ A: 'x' }] }, { A: '' })
    expect(missingName[0].errors).toContain('Missing full name')
  })
})

describe('detectDuplicates — email key, never name alone (spec §6)', () => {
  const existing: ExistingRegistration[] = [
    { participant_id: 'p1', full_name: 'Juan D', email: 'juan@example.com', registration_id: 'r1' },
  ]
  const rows = [
    { rowNumber: 2, fullName: 'Juan Dela Cruz', email: 'juan@example.com', email2: null, phone: null, organization: null, department: null, coursePosition: null, customData: {}, errors: [] },
    { rowNumber: 3, fullName: 'Maria Santos', email: 'maria@example.com', email2: null, phone: null, organization: null, department: null, coursePosition: null, customData: {}, errors: [] },
  ] as never as Parameters<typeof detectDuplicates>[0]

  it('skips email duplicates when action=skip', () => {
    const d = detectDuplicates(rows, existing, 'skip')
    expect(d[0].action).toBe('skip')
    expect(d[1].action).toBe('import')
  })

  it('updates existing registration when action=update', () => {
    const d = detectDuplicates(rows, existing, 'update')
    expect(d[0].action).toBe('update')
    expect(d[0].existingRegistrationId).toBe('r1')
  })

  it('imports as separate registration when action=new', () => {
    const d = detectDuplicates(rows, existing, 'new')
    expect(d[0].action).toBe('import')
  })

  it('same name but different email is NOT a duplicate', () => {
    const sameNameDiffEmail = [
      { rowNumber: 2, fullName: 'Juan D', email: 'other@example.com', phone: null, organization: null, department: null, coursePosition: null, customData: {}, errors: [] },
    ] as never as Parameters<typeof detectDuplicates>[0]
    const d = detectDuplicates(sameNameDiffEmail, existing, 'skip')
    expect(d[0].action).toBe('import')
  })

  it('invalid rows are skipped with their errors', () => {
    const bad = [
      { rowNumber: 2, fullName: '', email: null, phone: null, organization: null, department: null, coursePosition: null, customData: {}, errors: ['Missing full name'] },
    ] as never as Parameters<typeof detectDuplicates>[0]
    const d = detectDuplicates(bad, existing, 'skip')
    expect(d[0].action).toBe('skip')
    expect(d[0].reason).toContain('Missing full name')
  })
})

describe('sanitizeCell — spreadsheet formula injection (spec §20)', () => {
  it('prefixes dangerous formula starts', () => {
    expect(sanitizeCell('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)")
    expect(sanitizeCell('+cmd')).toBe("'+cmd")
    expect(sanitizeCell('-1')).toBe("'-1")
    expect(sanitizeCell('@cmd')).toBe("'@cmd")
  })
  it('leaves safe values untouched', () => {
    expect(sanitizeCell('Juan Dela Cruz')).toBe('Juan Dela Cruz')
    expect(sanitizeCell('09171234567')).toBe('09171234567')
  })
})
