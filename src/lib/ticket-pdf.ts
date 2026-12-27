/**
 * Ticket / document PDF rendering with pdf-lib (pure JS — works on Vercel
 * serverless without native binaries). Draws the uploaded background image and
 * positioned fields from the template JSON, embedding the participant QR.
 */
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import type { TemplateField } from '@/lib/schemas'
import { renderPlaceholders, type PlaceholderData } from '@/lib/placeholders'

export interface TicketRenderInput {
  fields: TemplateField[]
  widthPx: number
  heightPx: number
  backgroundUrl: string | null
  backgroundBytes: Uint8Array | null
  data: PlaceholderData
  qrDataUrl?: string // data:image/png;base64,...
}

function hexToRgb(hex: string) {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex)
  if (!m) return rgb(0.1, 0.1, 0.1)
  return rgb(parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255)
}

/**
 * Resolve a template field's (font_family, bold, italic) to a pdf-lib
 * standard font. Unknown/missing values fall back to Helvetica (old templates
 * saved before font_family/italic existed).
 */
export function resolveFontName(f: {
  font_family?: string | null
  bold?: boolean | null
  italic?: boolean | null
}): StandardFonts {
  const family = f.font_family ?? 'helvetica'
  const style =
    f.bold && f.italic ? 'BoldItalic' : f.bold ? 'Bold' : f.italic ? 'Italic' : ''
  if (family === 'times') {
    if (style === 'BoldItalic') return StandardFonts.TimesRomanBoldItalic
    if (style === 'Bold') return StandardFonts.TimesRomanBold
    if (style === 'Italic') return StandardFonts.TimesRomanItalic
    return StandardFonts.TimesRoman
  }
  if (family === 'courier') {
    if (style === 'BoldItalic') return StandardFonts.CourierBoldOblique
    if (style === 'Bold') return StandardFonts.CourierBold
    if (style === 'Italic') return StandardFonts.CourierOblique
    return StandardFonts.Courier
  }
  if (style === 'BoldItalic') return StandardFonts.HelveticaBoldOblique
  if (style === 'Bold') return StandardFonts.HelveticaBold
  if (style === 'Italic') return StandardFonts.HelveticaOblique
  return StandardFonts.Helvetica
}

export async function renderTicketPdf(input: TicketRenderInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  // 72dpi PDF points from template pixels (1px ≈ 0.75pt) — preserves proportions
  const page = pdf.addPage([input.widthPx * 0.75, input.heightPx * 0.75])

  if (input.backgroundBytes) {
    let embedded
    try {
      embedded = await pdf.embedPng(input.backgroundBytes)
    } catch {
      embedded = await pdf.embedJpg(input.backgroundBytes)
    }
    page.drawImage(embedded, { x: 0, y: 0, width: page.getWidth(), height: page.getHeight() })
  }

  // fonts are embedded lazily per variant actually used by the template
  const fontCache = new Map<StandardFonts, Awaited<ReturnType<typeof pdf.embedFont>>>()
  const getFont = async (name: StandardFonts) => {
    if (!fontCache.has(name)) fontCache.set(name, await pdf.embedFont(name))
    return fontCache.get(name)!
  }

  let qrImage = null
  if (input.qrDataUrl?.startsWith('data:image/png;base64,')) {
    qrImage = await pdf.embedPng(Buffer.from(input.qrDataUrl.split(',')[1], 'base64'))
  }

  for (const f of input.fields) {
    const x = (f.x * 0.75) as number
    const y = page.getHeight() - ((f.y + f.h) * 0.75) // flip: PDF origin is bottom-left
    const w = f.w * 0.75
    const h = f.h * 0.75

    if (f.type === 'qr') {
      if (qrImage) {
        page.drawImage(qrImage, { x, y, width: w, height: h })
      } else {
        page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.8, 0.8, 0.8), borderWidth: 1 })
      }
      continue
    }

    const { text } = renderPlaceholders(`{{${f.placeholder}}}`, input.data)
    const useFont = await getFont(resolveFontName(f))
    const size = f.font_size * 0.75
    let textWidth = useFont.widthOfTextAtSize(text, size)
    // scale long text down to fit the field box
    if (textWidth > w && textWidth > 0) {
      const scaled = Math.max(6, size * (w / textWidth))
      textWidth = useFont.widthOfTextAtSize(text, scaled)
      const tx = f.align === 'center' ? x + (w - textWidth) / 2 : f.align === 'right' ? x + w - textWidth : x
      page.drawText(text, { x: tx, y: y + (h - scaled) / 2 + scaled * 0.2, size: scaled, font: useFont, color: hexToRgb(f.color) })
    } else {
      const tx = f.align === 'center' ? x + (w - textWidth) / 2 : f.align === 'right' ? x + w - textWidth : x
      page.drawText(text, { x: tx, y: y + (h - size) / 2 + size * 0.2, size, font: useFont, color: hexToRgb(f.color) })
    }
  }

  return pdf.save()
}
