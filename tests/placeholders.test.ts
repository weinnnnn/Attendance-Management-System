import { describe, it, expect } from 'vitest'
import {
  renderPlaceholders,
  splitName,
  buildPlaceholderData,
  availablePlaceholders,
} from '@/lib/placeholders'

describe('renderPlaceholders', () => {
  const data = {
    participant_name: 'Juan Dela Cruz',
    first_name: 'Juan',
    event_name: 'ITSO 2026',
    ticket_number: 'TK-ITSO2026-00001',
  }

  it('replaces known placeholders', () => {
    const { text, unresolved } = renderPlaceholders('Hello {{first_name}}, welcome to {{event_name}}!', data)
    expect(text).toBe('Hello Juan, welcome to ITSO 2026!')
    expect(unresolved).toHaveLength(0)
  })

  it('is whitespace and case tolerant', () => {
    const { text } = renderPlaceholders('{{  PARTICIPANT_NAME  }}', data)
    expect(text).toBe('Juan Dela Cruz')
  })

  it('leaves unknown placeholders visible and reports them (never silently dropped)', () => {
    const { text, unresolved } = renderPlaceholders('Hi {{first_name}}, seat: {{seat_number}}', data)
    expect(text).toContain('{{seat_number}}')
    expect(unresolved).toEqual(['{{seat_number}}'])
  })

  it('renders QR and custom fields when provided', () => {
    const { text } = renderPlaceholders('{{qr_code}} {{custom_field_name}}', {
      ...data,
      qr_code: 'data:image/png;base64,xxx',
      custom_field_name: 'A-12',
    })
    expect(text).toBe('data:image/png;base64,xxx A-12')
  })
})

describe('splitName', () => {
  it('splits first and last name', () => {
    expect(splitName('Juan Dela Cruz')).toEqual({ first_name: 'Juan Dela', last_name: 'Cruz' })
  })
  it('handles single names', () => {
    expect(splitName('Juan')).toEqual({ first_name: 'Juan', last_name: '' })
  })
})

describe('buildPlaceholderData', () => {
  it('builds the full ticket/email placeholder map', () => {
    const data = buildPlaceholderData({
      fullName: 'Maria Santos',
      email: 'maria@example.com',
      eventName: 'Leadership Seminar',
      eventStartAt: '2026-01-15T01:00:00Z',
      eventVenue: 'Main Hall',
      registrationNumber: 'REG-LS2026-00007',
      ticketNumber: 'TK-LS2026-00007',
      customData: { course_year: 'BSIT 3' },
    })
    expect(data.first_name).toBe('Maria')
    expect(data.last_name).toBe('Santos')
    expect(data.event_date).toMatch(/Jan 2026/) // Asia/Manila display: 15 Jan 2026, 9:00 AM
    expect(data.event_venue).toBe('Main Hall')
    expect(data.registration_number).toBe('REG-LS2026-00007')
    expect(data.course_year).toBe('BSIT 3')
    expect(availablePlaceholders(data).length).toBeGreaterThan(10)
  })
})
