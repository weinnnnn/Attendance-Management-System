'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { QrCode, Save, Wand2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'
import type { TemplateField } from '@/lib/schemas'

interface Template {
  id?: string
  kind: 'ticket'
  name: string
  event_id: string | null
  background_url: string | null
  width_px: number
  height_px: number
  fields: TemplateField[]
}

const TEXT_PLACEHOLDERS = [
  'participant_name', 'first_name', 'last_name', 'email', 'phone', 'organization',
  'event_name', 'event_date', 'event_venue', 'registration_number', 'ticket_number',
]

const DEFAULT_FIELDS: TemplateField[] = [
  { id: 'f1', type: 'text', placeholder: 'participant_name', x: 40, y: 60, w: 400, h: 40, font_size: 28, color: '#111111', align: 'left', bold: true },
  { id: 'f2', type: 'text', placeholder: 'event_name', x: 40, y: 110, w: 400, h: 30, font_size: 18, color: '#444444', align: 'left', bold: false },
  { id: 'f3', type: 'text', placeholder: 'ticket_number', x: 40, y: 150, w: 300, h: 26, font_size: 14, color: '#666666', align: 'left', bold: false },
  { id: 'f4', type: 'qr', placeholder: 'qr_code', x: 700, y: 60, w: 200, h: 200, font_size: 16, color: '#111111', align: 'center', bold: false },
]

export default function TicketsPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const [eventId, setEventId] = useState<string | null>(null)
  const [tpl, setTpl] = useState<Template>({
    kind: 'ticket',
    name: 'Ticket template',
    event_id: null,
    background_url: null,
    width_px: 1000,
    height_px: 400,
    fields: DEFAULT_FIELDS,
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [qrSample, setQrSample] = useState<string>('')

  useMemo(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: event } = await supabase.from('events').select('ticket_template_id').eq('id', p.id).single()
      if (event?.ticket_template_id) {
        const { data: t } = await supabase.from('templates').select('*').eq('id', event.ticket_template_id).single()
        if (t) setTpl(t as unknown as Template)
      }
    })
  }, [params])

  // sample QR for preview
  useEffect(() => {
    import('qrcode').then((QR) => QR.default.toDataURL('SAMPLE-QR', { margin: 0 }).then(setQrSample))
  }, [])

  const sel = tpl.fields.find((f) => f.id === selected) ?? null

  const updateField = useCallback(
    (id: string, patch: Partial<TemplateField>) =>
      setTpl((t) => ({ ...t, fields: t.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
    []
  )

  async function uploadBackground(file: File) {
    if (!eventId) return
    if (!/^image\/(png|jpe?g)$/.test(file.type)) return setMessage('Background must be PNG or JPG')
    if (file.size > 8 * 1024 * 1024) return setMessage('Background must be under 8 MB')
    const supabase = createClient()
    const path = `tickets/${eventId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '')}`
    const { error } = await supabase.storage.from('templates').upload(path, file, { contentType: file.type })
    if (error) return setMessage(error.message)
    const { data } = supabase.storage.from('templates').getPublicUrl(path)
    const img = new Image()
    img.onload = () => setTpl((t) => ({ ...t, background_url: data.publicUrl, width_px: img.width, height_px: img.height }))
    img.src = data.publicUrl
    setMessage(null)
  }

  async function save() {
    if (!eventId) return
    setSaving(true)
    setMessage(null)
    const supabase = createClient()
    const payload = { ...tpl, event_id: eventId }
    const { data, error } = tpl.id
      ? await supabase.from('templates').update(payload).eq('id', tpl.id).select('id').single()
      : await supabase.from('templates').insert(payload).select('id').single()
    setSaving(false)
    if (error) return setMessage(error.message)
    setTpl((t) => ({ ...t, id: data.id }))
    setMessage('Template saved.')
  }

  async function generateAll() {
    if (!eventId) return
    setGenerating(true)
    setMessage(null)
    if (!tpl.id) await save()
    const res = await fetch('/api/tickets/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, template_id: tpl.id }),
    })
    const json = (await res.json()) as { generated?: number; error?: string; errors?: string[] }
    setGenerating(false)
    setMessage(json.error ? json.error : `Generated ${json.generated} tickets with unique QR tokens.`)
    router.refresh()
  }

  function addField(type: 'text' | 'qr') {
    const f: TemplateField = {
      id: `f${Date.now()}`,
      type,
      placeholder: type === 'qr' ? 'qr_code' : 'participant_name',
      x: 40, y: 200, w: type === 'qr' ? 180 : 300, h: type === 'qr' ? 180 : 32,
      font_size: 16, color: '#111111', align: 'left', bold: false,
    }
    setTpl((t) => ({ ...t, fields: [...t.fields, f] }))
    setSelected(f.id)
  }

  // ---- drag & drop positioning (mouse + touch) -----------------------------
  const dragRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number; scale: { x: number; y: number }; moved: boolean } | null>(null)

  const onFieldPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, f: TemplateField) => {
      const canvas = e.currentTarget.parentElement
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      dragRef.current = {
        id: f.id,
        startX: e.clientX,
        startY: e.clientY,
        origX: f.x,
        origY: f.y,
        scale: { x: tpl.width_px / rect.width, y: tpl.height_px / rect.height },
        moved: false,
      }
      setSelected(f.id)
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [tpl.width_px, tpl.height_px]
  )

  const onFieldPointerMove = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>) => {
      const d = dragRef.current
      if (!d) return
      const dx = (e.clientX - d.startX) * d.scale.x
      const dy = (e.clientY - d.startY) * d.scale.y
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) d.moved = true
      const snap = (v: number) => Math.max(0, Math.round(v / 5) * 5)
      updateField(d.id, { x: snap(d.origX + dx), y: snap(d.origY + dy) })
    },
    [updateField]
  )

  const onFieldPointerUp = useCallback(() => {
    dragRef.current = null
  }, [])

  return (
    <>
      <PageHeader
        title="Ticket builder"
        description="Upload a ticket design as background, position fields, then generate personalized tickets with unique QR codes."
        actions={
          <>
            <Button variant="secondary" onClick={save} disabled={saving}>
              <Save className="h-4 w-4" aria-hidden /> Save template
            </Button>
            <Button onClick={generateAll} disabled={generating}>
              <Wand2 className="h-4 w-4" aria-hidden /> {generating ? 'Generating…' : 'Generate all tickets'}
            </Button>
          </>
        }
      />

      <div className="glass mb-4 p-3 text-sm text-[var(--muted-foreground)]">
        <span className="font-medium text-[var(--foreground)]">How to send tickets:</span>{' '}
        1) upload a background and click “Save template” → 2) click “Generate all tickets” → 3) open{' '}
        <strong>Email tickets</strong> in the sidebar and click “Send to participants”.
      </div>

      {message ? (
        <p role="status" className="glass mb-4 p-3 text-sm">
          {message}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
        {/* Canvas preview */}
        <div className="glass p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input
              type="file"
              accept="image/png,image/jpeg"
              id="bg-upload"
              className="sr-only"
              onChange={(e) => e.target.files?.[0] && uploadBackground(e.target.files[0])}
            />
            <Button variant="secondary" size="sm" onClick={() => document.getElementById('bg-upload')?.click()}>
              Upload background (PNG/JPG)
            </Button>
            <Button variant="secondary" size="sm" onClick={() => addField('text')}>Add text field</Button>
            <Button variant="secondary" size="sm" onClick={() => addField('qr')}>
              <QrCode className="h-4 w-4" aria-hidden /> Add QR code
            </Button>
          </div>
          <div
            className="relative mx-auto w-full overflow-hidden rounded-xl border border-[rgb(var(--border))] bg-white"
            style={{ aspectRatio: `${tpl.width_px} / ${tpl.height_px}` }}
          >
            {tpl.background_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={tpl.background_url} alt="Ticket background" className="absolute inset-0 h-full w-full object-fill" />
            ) : (
              <div className="absolute inset-0 bg-gradient-to-br from-slate-100 to-slate-200" />
            )}
            {tpl.fields.map((f) => (
              <button
                type="button"
                key={f.id}
                onPointerDown={(e) => onFieldPointerDown(e, f)}
                onPointerMove={onFieldPointerMove}
                onPointerUp={onFieldPointerUp}
                onPointerCancel={onFieldPointerUp}
                aria-label={`Field ${f.placeholder} — drag to reposition`}
                className="absolute cursor-move touch-none"
                style={{
                  left: `${(f.x / tpl.width_px) * 100}%`,
                  top: `${(f.y / tpl.height_px) * 100}%`,
                  width: `${(f.w / tpl.width_px) * 100}%`,
                  height: `${(f.h / tpl.height_px) * 100}%`,
                }}
              >
                {f.type === 'qr' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={qrSample} alt="" className={`h-full w-full object-contain ${selected === f.id ? 'outline outline-2 outline-[var(--primary)]' : ''}`} />
                ) : (
                  <span
                    className={`block truncate leading-none ${selected === f.id ? 'outline outline-2 outline-[var(--primary)]' : ''}`}
                    style={{
                      fontSize: `${(f.font_size / tpl.width_px) * 100}cqw`,
                      color: f.color,
                      fontWeight: f.bold ? 700 : 400,
                      textAlign: f.align,
                      fontSizeAdjust: 'none',
                      containerType: 'inline-size',
                    }}
                  >
                    {`{{${f.placeholder}}}`}
                  </span>
                )}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-[var(--muted-foreground)]">
            Preview at {tpl.width_px}×{tpl.height_px}px. <strong>Drag fields directly on the preview</strong> (mouse or
            finger) to reposition them, or type exact X/Y values on the right.
          </p>
        </div>

        {/* Field properties */}
        <div className="glass space-y-4 p-4">
          <h2 className="font-semibold">Field properties</h2>
          {sel ? (
            <>
              <Field label="Type" htmlFor="f-type">
                <Select id="f-type" value={sel.type} onChange={(e) => updateField(sel.id, { type: e.target.value as 'text' | 'qr' })}>
                  <option value="text">Text</option>
                  <option value="qr">QR code</option>
                </Select>
              </Field>
              {sel.type === 'text' ? (
                <Field label="Placeholder" htmlFor="f-ph" hint="Connected to registration data">
                  <Select id="f-ph" value={sel.placeholder} onChange={(e) => updateField(sel.id, { placeholder: e.target.value })}>
                    {TEXT_PLACEHOLDERS.map((p) => (
                      <option key={p} value={p}>{`{{${p}}}`}</option>
                    ))}
                  </Select>
                </Field>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                <Field label="X" htmlFor="f-x"><Input id="f-x" type="number" value={sel.x} onChange={(e) => updateField(sel.id, { x: +e.target.value })} /></Field>
                <Field label="Y" htmlFor="f-y"><Input id="f-y" type="number" value={sel.y} onChange={(e) => updateField(sel.id, { y: +e.target.value })} /></Field>
                <Field label="Width" htmlFor="f-w"><Input id="f-w" type="number" value={sel.w} onChange={(e) => updateField(sel.id, { w: +e.target.value })} /></Field>
                <Field label="Height" htmlFor="f-h"><Input id="f-h" type="number" value={sel.h} onChange={(e) => updateField(sel.id, { h: +e.target.value })} /></Field>
              </div>
              {sel.type === 'text' ? (
                <>
                  <Field label="Font size (px)" htmlFor="f-fs"><Input id="f-fs" type="number" value={sel.font_size} onChange={(e) => updateField(sel.id, { font_size: +e.target.value })} /></Field>
                  <Field label="Text color" htmlFor="f-color"><Input id="f-color" type="color" value={sel.color} onChange={(e) => updateField(sel.id, { color: e.target.value })} /></Field>
                  <Field label="Align" htmlFor="f-align">
                    <Select id="f-align" value={sel.align} onChange={(e) => updateField(sel.id, { align: e.target.value as 'left' | 'center' | 'right' })}>
                      <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                    </Select>
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={sel.bold} onChange={(e) => updateField(sel.id, { bold: e.target.checked })} /> Bold
                  </label>
                </>
              ) : null}
              <Button variant="danger" size="sm" onClick={() => { setTpl((t) => ({ ...t, fields: t.fields.filter((f) => f.id !== sel.id) })); setSelected(null) }}>
                Remove field
              </Button>
            </>
          ) : (
            <p className="text-sm text-[var(--muted-foreground)]">Select a field on the preview to edit it.</p>
          )}
          <Field label="Template name" htmlFor="t-name"><Input id="t-name" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} /></Field>
        </div>
      </div>
    </>
  )
}
