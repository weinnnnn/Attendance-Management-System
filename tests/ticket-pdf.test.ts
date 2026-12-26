import { describe, it, expect } from 'vitest'
import { renderTicketPdf } from '@/lib/ticket-pdf'

// minimal 1x1 PNG for background embedding
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

describe('renderTicketPdf (pdf-lib, pure JS — runs on Vercel without native deps)', () => {
  it('renders background, text fields and QR into a valid PDF', async () => {
    const bytes = await renderTicketPdf({
      fields: [
        { id: 'f1', type: 'text', placeholder: 'participant_name', x: 40, y: 60, w: 400, h: 40, font_size: 28, color: '#111111', align: 'left', bold: true },
        { id: 'f2', type: 'text', placeholder: 'ticket_number', x: 40, y: 110, w: 300, h: 26, font_size: 14, color: '#666666', align: 'left', bold: false },
        { id: 'f3', type: 'qr', placeholder: 'qr_code', x: 700, y: 60, w: 200, h: 200, font_size: 16, color: '#111111', align: 'center', bold: false },
      ],
      widthPx: 1000,
      heightPx: 400,
      backgroundUrl: null,
      backgroundBytes: new Uint8Array(PNG_1PX),
      data: { participant_name: 'Juan Dela Cruz', ticket_number: 'TK-ITSO2026-00001' },
      qrDataUrl: 'data:image/png;base64,' + PNG_1PX.toString('base64'),
    })
    const header = Buffer.from(bytes.slice(0, 5)).toString()
    expect(header).toBe('%PDF-')
    expect(bytes.length).toBeGreaterThan(800)
  })

  it('draws a placeholder rectangle when QR data is missing (never crashes the email worker)', async () => {
    const bytes = await renderTicketPdf({
      fields: [{ id: 'f1', type: 'qr', placeholder: 'qr_code', x: 0, y: 0, w: 100, h: 100, font_size: 16, color: '#111111', align: 'center', bold: false }],
      widthPx: 300,
      heightPx: 200,
      backgroundUrl: null,
      backgroundBytes: null,
      data: {},
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
  })
})
