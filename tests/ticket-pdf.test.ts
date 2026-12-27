import { describe, it, expect } from 'vitest'
import { renderTicketPdf, resolveFontName } from '@/lib/ticket-pdf'
import { StandardFonts } from 'pdf-lib'

// minimal 1x1 PNG for background embedding
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
)

describe('renderTicketPdf (pdf-lib, pure JS — runs on Vercel without native deps)', () => {
  it('renders background, text fields and QR into a valid PDF', async () => {
    const bytes = await renderTicketPdf({
      fields: [
        { id: 'f1', type: 'text', placeholder: 'participant_name', x: 40, y: 60, w: 400, h: 40, font_size: 28, color: '#111111', align: 'left', bold: true, italic: false, font_family: 'helvetica' },
        { id: 'f2', type: 'text', placeholder: 'ticket_number', x: 40, y: 110, w: 300, h: 26, font_size: 14, color: '#666666', align: 'left', bold: false, italic: false, font_family: 'helvetica' },
        { id: 'f3', type: 'qr', placeholder: 'qr_code', x: 700, y: 60, w: 200, h: 200, font_size: 16, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica' },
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
      fields: [{ id: 'f1', type: 'qr', placeholder: 'qr_code', x: 0, y: 0, w: 100, h: 100, font_size: 16, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica' }],
      widthPx: 300,
      heightPx: 200,
      backgroundUrl: null,
      backgroundBytes: null,
      data: {},
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
  })
})

describe('resolveFontName (font family × bold/italic → PDF standard font)', () => {
  it('maps every family and style combination', () => {
    expect(resolveFontName({})).toBe(StandardFonts.Helvetica)
    expect(resolveFontName({ font_family: 'helvetica', bold: true })).toBe(StandardFonts.HelveticaBold)
    expect(resolveFontName({ font_family: 'helvetica', italic: true })).toBe(StandardFonts.HelveticaOblique)
    expect(resolveFontName({ font_family: 'helvetica', bold: true, italic: true })).toBe(StandardFonts.HelveticaBoldOblique)
    expect(resolveFontName({ font_family: 'times' })).toBe(StandardFonts.TimesRoman)
    expect(resolveFontName({ font_family: 'times', bold: true })).toBe(StandardFonts.TimesRomanBold)
    expect(resolveFontName({ font_family: 'times', italic: true })).toBe(StandardFonts.TimesRomanItalic)
    expect(resolveFontName({ font_family: 'times', bold: true, italic: true })).toBe(StandardFonts.TimesRomanBoldItalic)
    expect(resolveFontName({ font_family: 'courier' })).toBe(StandardFonts.Courier)
    expect(resolveFontName({ font_family: 'courier', bold: true })).toBe(StandardFonts.CourierBold)
    expect(resolveFontName({ font_family: 'courier', italic: true })).toBe(StandardFonts.CourierOblique)
    expect(resolveFontName({ font_family: 'courier', bold: true, italic: true })).toBe(StandardFonts.CourierBoldOblique)
  })

  it('falls back to Helvetica for unknown or missing values (old templates)', () => {
    expect(resolveFontName({ font_family: 'comic-sans', bold: false })).toBe(StandardFonts.Helvetica)
    expect(resolveFontName({ font_family: null })).toBe(StandardFonts.Helvetica)
  })

  it('renders a PDF with mixed font families and styles', async () => {
    const bytes = await renderTicketPdf({
      fields: [
        { id: 'f1', type: 'text', placeholder: 'participant_name', x: 40, y: 60, w: 400, h: 40, font_size: 28, color: '#111111', align: 'left', bold: true, italic: false, font_family: 'times' },
        { id: 'f2', type: 'text', placeholder: 'event_name', x: 40, y: 110, w: 400, h: 30, font_size: 18, color: '#444444', align: 'left', bold: false, italic: true, font_family: 'courier' },
      ],
      widthPx: 1000,
      heightPx: 400,
      backgroundUrl: null,
      backgroundBytes: null,
      data: { participant_name: 'Juan Dela Cruz', event_name: 'Sample Event' },
    })
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe('%PDF-')
  })
})
