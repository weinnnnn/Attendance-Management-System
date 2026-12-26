/**
 * Placeholder engine — pure functions shared by tickets, emails and documents.
 * Placeholders: {{participant_name}} {{first_name}} {{last_name}} {{email}}
 * {{phone}} {{event_name}} {{event_date}} {{event_venue}} {{registration_number}}
 * {{organization}} {{ticket_number}} {{qr_code}} plus any custom field key.
 */

export interface PlaceholderData {
  participant_name?: string
  first_name?: string
  last_name?: string
  email?: string
  phone?: string
  organization?: string
  event_name?: string
  event_date?: string
  event_venue?: string
  registration_number?: string
  ticket_number?: string
  qr_code?: string
  document_number?: string
  attendance_duration?: string
  attendance_percentage?: string
  [key: string]: string | undefined // custom fields
}

const PLACEHOLDER_RE = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi

export function availablePlaceholders(data: PlaceholderData): string[] {
  return Object.keys(data).sort()
}

/** Replace {{placeholders}} with resolved values; unknown ones are left visible and reported. */
export function renderPlaceholders(template: string, data: PlaceholderData): { text: string; unresolved: string[] } {
  const unresolved: string[] = []
  const text = template.replace(PLACEHOLDER_RE, (full, key: string) => {
    const lower = key.toLowerCase()
    if (data[lower] !== undefined && data[lower] !== null && data[lower] !== '') return data[lower] as string
    unresolved.push(full)
    return full
  })
  return { text, unresolved: [...new Set(unresolved)] }
}

export function splitName(fullName: string): { first_name: string; last_name: string } {
  const parts = fullName.trim().split(/\s+/)
  if (parts.length === 1) return { first_name: parts[0], last_name: '' }
  return { first_name: parts.slice(0, -1).join(' '), last_name: parts[parts.length - 1] }
}

/** Spec §21 default date format: DD MMM YYYY. */
export function formatEventDate(startAt: string | null, tz = 'Asia/Manila'): string {
  if (!startAt) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(startAt))
}

/** Build the placeholder map for one registration. */
export function buildPlaceholderData(input: {
  fullName: string
  email?: string | null
  phone?: string | null
  organization?: string | null
  eventName: string
  eventStartAt: string | null
  eventVenue?: string | null
  eventTimezone?: string
  registrationNumber: string
  ticketNumber?: string | null
  documentNumber?: string | null
  qrDataUrl?: string
  customData?: Record<string, unknown>
  attendanceMinutes?: number
  attendancePct?: number
}): PlaceholderData {
  const name = splitName(input.fullName)
  return {
    participant_name: input.fullName,
    ...name,
    email: input.email ?? '',
    phone: input.phone ?? '',
    organization: input.organization ?? '',
    event_name: input.eventName,
    event_date: formatEventDate(input.eventStartAt, input.eventTimezone),
    event_venue: input.eventVenue ?? '',
    registration_number: input.registrationNumber,
    ticket_number: input.ticketNumber ?? '',
    document_number: input.documentNumber ?? '',
    qr_code: input.qrDataUrl ?? '',
    attendance_duration:
      input.attendanceMinutes !== undefined
        ? `${Math.floor(input.attendanceMinutes / 60)} hr ${input.attendanceMinutes % 60} min`
        : '',
    attendance_percentage:
      input.attendancePct !== undefined ? `${input.attendancePct.toFixed(1)}%` : '',
    ...(input.customData as Record<string, string>),
  }
}
