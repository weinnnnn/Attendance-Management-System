/**
 * Registration import logic — pure functions (unit-tested):
 * file parsing (CSV/XLSX), field-mapping inference, duplicate detection,
 * validation. Parsed client-side; nothing touches the DB until confirmation.
 */
import Papa from 'papaparse'
import * as XLSX from 'xlsx'

export interface ParsedSheet {
  headers: string[]
  rows: Record<string, string>[]
}

export function parseCsv(content: string): ParsedSheet {
  const result = Papa.parse<Record<string, string>>(content, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (h) => h.trim(),
  })
  return { headers: result.meta.fields ?? [], rows: result.data }
}

export function parseExcel(buffer: ArrayBuffer): ParsedSheet {
  const wb = XLSX.read(buffer, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json<Record<string, string>>(ws, { defval: '' })
  const headers = rows.length ? Object.keys(rows[0]) : []
  return { headers, rows }
}

// ---------------------------------------------------------------- mapping ---
export type TargetField =
  | 'full_name'
  | 'email'
  | 'phone'
  | 'organization'
  | 'department'
  | 'course_position'
  | string // custom field key

export interface FieldMapping {
  [column: string]: TargetField | '' // '' = ignored
}

const TARGETS: { field: string; patterns: RegExp[] }[] = [
  { field: 'full_name', patterns: [/full\s*name/i, /^name$/i, /participant\s*name/i, /name\s*\(?last,\s*first/i] },
  { field: 'email', patterns: [/e[- ]?mail/i] },
  { field: 'phone', patterns: [/contact\s*(number|no|phone)/i, /^phone/i, /^mobile/i, /cellphone/i] },
  { field: 'organization', patterns: [/organi[sz]ation/i, /^company/i, /^office/i, /^agency/i] },
  { field: 'department', patterns: [/department/i, /^college$/i, /^unit$/i] },
  { field: 'course_position', patterns: [/course\s*(&|and)?\s*year/i, /^course$/i, /^position$/i, /^program$/i, /^strand$/i, /^year\s*&?\s*section/i] },
]

/** Suggest a mapping from spreadsheet headers to database fields. */
export function inferMapping(headers: string[], customFields: string[] = []): FieldMapping {
  const used = new Set<string>()
  const mapping: FieldMapping = {}
  for (const header of headers) {
    let match: string | '' = ''
    for (const target of TARGETS) {
      if (used.has(target.field)) continue
      if (target.patterns.some((p) => p.test(header))) {
        match = target.field
        used.add(target.field)
        break
      }
    }
    if (!match) {
      const custom = customFields.find((c) => header.toLowerCase().includes(c.toLowerCase()))
      if (custom) match = custom
    }
    mapping[header] = match
  }
  return mapping
}

export interface MappedRow {
  rowNumber: number
  fullName: string
  email: string | null
  phone: string | null
  organization: string | null
  department: string | null
  coursePosition: string | null
  customData: Record<string, string>
  errors: string[]
}

export function applyMapping(sheet: ParsedSheet, mapping: FieldMapping): MappedRow[] {
  return sheet.rows.map((row, i) => {
    const out: MappedRow = {
      rowNumber: i + 2, // +2: header row and 1-based numbering
      fullName: '',
      email: null,
      phone: null,
      organization: null,
      department: null,
      coursePosition: null,
      customData: {},
      errors: [],
    }
    for (const [column, target] of Object.entries(mapping)) {
      const value = (row[column] ?? '').toString().trim()
      if (!target || !value) continue
      switch (target) {
        case 'full_name': out.fullName = value; break
        case 'email': out.email = value.toLowerCase(); break
        case 'phone': out.phone = value; break
        case 'organization': out.organization = value; break
        case 'department': out.department = value; break
        case 'course_position': out.coursePosition = value; break
        default: out.customData[target] = value
      }
    }
    if (!out.fullName) out.errors.push('Missing full name')
    if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) {
      out.errors.push('Invalid email format')
      out.email = null
    }
    return out
  })
}

// ------------------------------------------------------------ duplicates ---
export type DuplicateAction = 'skip' | 'update' | 'new'

export interface ExistingRegistration {
  participant_id: string
  email: string | null
  full_name: string
  registration_id: string
}

export interface RowDecision {
  rowNumber: number
  action: 'import' | 'skip' | 'update' | 'link_existing'
  existingRegistrationId?: string
  reason?: string
}

/**
 * Detect duplicates against the event's existing registrations using email
 * (never name alone, per spec). Returns a per-row decision.
 */
export function detectDuplicates(
  rows: MappedRow[],
  existing: ExistingRegistration[],
  duplicateAction: DuplicateAction,
  uniqueKeyFields: string[] = ['email']
): RowDecision[] {
  const byEmail = new Map(existing.filter((e) => e.email).map((e) => [e.email!.toLowerCase(), e]))
  const decisions: RowDecision[] = []

  for (const row of rows) {
    const match =
      uniqueKeyFields.includes('email') && row.email ? byEmail.get(row.email) : undefined

    if (match) {
      if (duplicateAction === 'skip') {
        decisions.push({ rowNumber: row.rowNumber, action: 'skip', reason: `Email ${row.email} already registered for this event` })
      } else if (duplicateAction === 'update') {
        decisions.push({ rowNumber: row.rowNumber, action: 'update', existingRegistrationId: match.registration_id, reason: 'Updates existing registration' })
      } else {
        decisions.push({ rowNumber: row.rowNumber, action: 'import', reason: 'Importing as separate registration (allowed by setting)' })
      }
    } else if (row.errors.length) {
      decisions.push({ rowNumber: row.rowNumber, action: 'skip', reason: row.errors.join('; ') })
    } else {
      decisions.push({ rowNumber: row.rowNumber, action: 'import' })
    }
  }
  return decisions
}

/** Export-cell hardening against spreadsheet formula injection. */
export function sanitizeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value.trim()) ? `'${value}` : value
}
