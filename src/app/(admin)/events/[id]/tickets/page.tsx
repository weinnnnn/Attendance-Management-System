/* eslint-disable react-hooks/refs --
  dragRef is read/written exclusively inside pointer-event handlers (onPointerDown/Move/Up)
  and window keyboard handlers. The compiler-based react-hooks/refs rule misattributes
  those reads to render time when the handlers are attached inside a .map() callback;
  verified by inspection: no ref is touched during render. */
'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  QrCode, Save, Wand2, Undo2, Redo2, Grid3x3, Magnet, ZoomIn, ZoomOut,
  Maximize, Layers, Trash2, Copy, ChevronUp, ChevronDown, BringToFront,
  SendToBack, AlignLeft, AlignCenterHorizontal, AlignRight, AlignStartVertical,
  AlignCenterVertical, AlignEndHorizontal, StretchHorizontal, Type, Library, FlaskConical,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/dialog'
import { useToast } from '@/components/ui/toast'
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

interface CustomFieldDef {
  key: string
  label?: string
  required?: boolean
}

const FONT_CSS: Record<string, string> = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  courier: '"Courier New", Courier, monospace',
}

const DEFAULT_FIELDS: TemplateField[] = [
  { id: 'f1', type: 'text', placeholder: 'participant_name', x: 40, y: 60, w: 400, h: 40, font_size: 28, color: '#111111', align: 'left', bold: true, italic: false, font_family: 'helvetica' },
  { id: 'f2', type: 'text', placeholder: 'event_name', x: 40, y: 110, w: 400, h: 30, font_size: 18, color: '#444444', align: 'left', bold: false, italic: false, font_family: 'helvetica' },
  { id: 'f3', type: 'text', placeholder: 'ticket_number', x: 40, y: 150, w: 300, h: 26, font_size: 14, color: '#666666', align: 'left', bold: false, italic: false, font_family: 'helvetica' },
  { id: 'f4', type: 'qr', placeholder: 'qr_code', x: 700, y: 60, w: 200, h: 200, font_size: 16, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica' },
]

/** Realistic values so the preview shows what participants will actually receive. */
const SAMPLE_DATA: Record<string, string> = {
  participant_name: 'Juan Dela Cruz',
  first_name: 'Juan',
  last_name: 'Dela Cruz',
  email: 'juan.delacruz@example.edu.ph',
  phone: '+63 917 123 4567',
  organization: 'Batangas State University',
  event_name: 'ITSO 2026 Innovation Summit',
  event_date: '14 Feb 2026, 8:00 AM',
  event_venue: 'RTC Auditorium',
  registration_number: 'REG-ITSO2026-00042',
  ticket_number: 'TK-ITSO2026-00042',
}

const BASE_PLACEHOLDERS = Object.keys(SAMPLE_DATA)

const HISTORY_LIMIT = 100
const DRAFT_DEBOUNCE_MS = 700

function newId() {
  return `f${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

function snapTo(v: number, step: number) {
  return Math.round(v / step) * step
}

export default function TicketsPage({ params }: { params: Promise<{ id: string }> }) {
  const router = useRouter()
  const toast = useToast()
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
  const [customFields, setCustomFields] = useState<CustomFieldDef[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [qrSample, setQrSample] = useState<string>('')
  const [showSample, setShowSample] = useState(true)
  const [snapOn, setSnapOn] = useState(true)
  const [gridOn, setGridOn] = useState(false)
  const [zoom, setZoom] = useState(1) // 1 = fit-to-container width
  const [dirty, setDirty] = useState(false)
  const [isSysAdmin, setIsSysAdmin] = useState(false)
  const [libOpen, setLibOpen] = useState(false)
  const [library, setLibrary] = useState<Template[]>([])
  const [draft, setDraft] = useState<{ tpl: Template; savedAt: string } | null>(null)

  // ---- undo/redo history -------------------------------------------------
  // refs are the source of truth; the mirrored state only triggers re-renders
  const [past, setPast] = useState<Template[]>([])
  const [future, setFuture] = useState<Template[]>([])
  const pastRef = useRef<Template[]>([])
  const futureRef = useRef<Template[]>([])
  const lastPushRef = useRef(0)
  // mirror of tpl so event handlers always mutate the freshest state
  // (multiple rapid events can fire between renders)
  const tplRef = useRef(tpl)
  useEffect(() => {
    tplRef.current = tpl
  }, [tpl])

  const pushHistory = useCallback((snapshot: Template, coalesce = false) => {
    const now = Date.now()
    if (coalesce && now - lastPushRef.current < DRAFT_DEBOUNCE_MS && pastRef.current.length > 0) return
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), snapshot]
    futureRef.current = []
    lastPushRef.current = now
    setPast(pastRef.current)
    setFuture([])
  }, [])

  /** Push the current tpl onto the undo stack, then apply a mutation. */
  const withHistory = useCallback(
    (mutate: (t: Template) => Template, opts?: { coalesce?: boolean }) => {
      const cur = tplRef.current
      pushHistory(cur, opts?.coalesce === true)
      const next = mutate(cur)
      tplRef.current = next
      setTpl(next)
      setDirty(true)
    },
    [pushHistory]
  )

  const undo = useCallback(() => {
    if (!pastRef.current.length) return
    const prev = pastRef.current[pastRef.current.length - 1]
    const cur = tplRef.current
    pastRef.current = pastRef.current.slice(0, -1)
    futureRef.current = [cur, ...futureRef.current].slice(0, HISTORY_LIMIT)
    tplRef.current = prev
    setPast(pastRef.current)
    setFuture(futureRef.current)
    setTpl(prev)
  }, [])

  const redo = useCallback(() => {
    if (!futureRef.current.length) return
    const next = futureRef.current[0]
    const cur = tplRef.current
    futureRef.current = futureRef.current.slice(1)
    pastRef.current = [...pastRef.current.slice(-(HISTORY_LIMIT - 1)), cur]
    tplRef.current = next
    setPast(pastRef.current)
    setFuture(futureRef.current)
    setTpl(next)
  }, [])

  // ---- load event + template --------------------------------------------
  const load = useCallback(async (id: string) => {
    const supabase = createClient()
    const { data: event } = await supabase
      .from('events')
      .select('ticket_template_id, custom_fields')
      .eq('id', id)
      .single()
    if (event?.custom_fields) setCustomFields(event.custom_fields as CustomFieldDef[])
    if (event?.ticket_template_id) {
      const { data: t } = await supabase.from('templates').select('*').eq('id', event.ticket_template_id).single()
      if (t) setTpl(t as unknown as Template)
    }
    const { data: roleRow } = await supabase
      .from('user_roles')
      .select('role')
      .eq('user_id', (await supabase.auth.getUser()).data.user?.id ?? '')
      .maybeSingle()
    setIsSysAdmin(roleRow?.role === 'super_admin' || roleRow?.role === 'system_admin')
    // unsaved draft?
    try {
      const raw = localStorage.getItem(`ams:ticket-draft:${id}`)
      if (raw) setDraft(JSON.parse(raw) as { tpl: Template; savedAt: string })
    } catch { /* corrupt draft — ignore */ }
  }, [])

  useEffect(() => {
    params.then((p) => {
      setEventId(p.id)
      load(p.id)
    })
  }, [params, load])

  // sample QR for preview
  useEffect(() => {
    import('qrcode').then((QR) => QR.default.toDataURL('SAMPLE-QR', { margin: 0 }).then(setQrSample))
  }, [])

  // warn before losing unsaved edits
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty) { e.preventDefault() }
    }
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  // autosave draft (debounced)
  useEffect(() => {
    if (!eventId || !dirty) return
    const t = setTimeout(() => {
      try { localStorage.setItem(`ams:ticket-draft:${eventId}`, JSON.stringify({ tpl, savedAt: new Date().toISOString() })) } catch { /* quota */ }
    }, 1200)
    return () => clearTimeout(t)
  }, [tpl, dirty, eventId])

  const sel = tpl.fields.find((f) => f.id === selected) ?? null
  const placeholderOptions = useMemo(
    () => [...BASE_PLACEHOLDERS, ...customFields.map((c) => c.key)],
    [customFields]
  )

  const previewText = useCallback(
    (f: TemplateField) => (showSample && SAMPLE_DATA[f.placeholder] ? SAMPLE_DATA[f.placeholder] : `{{${f.placeholder}}}`),
    [showSample]
  )

  const updateField = useCallback(
    (id: string, patch: Partial<TemplateField>, coalesce = false) =>
      withHistory((t) => ({ ...t, fields: t.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) }), { coalesce }),
    [withHistory]
  )

  function addField(type: 'text' | 'qr') {
    const f: TemplateField = {
      id: newId(),
      type,
      placeholder: type === 'qr' ? 'qr_code' : 'participant_name',
      x: Math.min(40, Math.max(0, tpl.width_px - 320)),
      y: Math.min(40 + tpl.fields.length * 10, Math.max(0, tpl.height_px - 60)),
      w: type === 'qr' ? 180 : 300,
      h: type === 'qr' ? 180 : 32,
      font_size: type === 'qr' ? 16 : 18,
      color: '#111111',
      align: type === 'qr' ? 'center' : 'left',
      bold: false,
      italic: false,
      font_family: 'helvetica',
    }
    withHistory((t) => ({ ...t, fields: [...t.fields, f] }))
    setSelected(f.id)
  }

  function duplicateField(id: string) {
    const src = tpl.fields.find((f) => f.id === id)
    if (!src) return
    const copy: TemplateField = { ...src, id: newId(), x: Math.min(src.x + 24, tpl.width_px - src.w), y: Math.min(src.y + 24, tpl.height_px - src.h) }
    withHistory((t) => ({ ...t, fields: [...t.fields, copy] }))
    setSelected(copy.id)
  }

  function deleteField(id: string) {
    withHistory((t) => ({ ...t, fields: t.fields.filter((f) => f.id !== id) }))
    setSelected((s) => (s === id ? null : s))
  }

  function reorderField(id: string, dir: 1 | -1) {
    withHistory((t) => {
      const i = t.fields.findIndex((f) => f.id === id)
      const j = i + dir
      if (i < 0 || j < 0 || j >= t.fields.length) return t
      const fields = [...t.fields]
      ;[fields[i], fields[j]] = [fields[j], fields[i]]
      return { ...t, fields }
    })
  }

  function bringToEnd(id: string, front: boolean) {
    withHistory((t) => {
      const f = t.fields.find((x) => x.id === id)
      if (!f) return t
      const rest = t.fields.filter((x) => x.id !== id)
      return { ...t, fields: front ? [...rest, f] : [f, ...rest] }
    })
  }

  function alignField(mode: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'fitw') {
    if (!sel) return
    const patch: Partial<TemplateField> = {}
    if (mode === 'left') patch.x = 0
    if (mode === 'hcenter') patch.x = Math.round((tpl.width_px - sel.w) / 2)
    if (mode === 'right') patch.x = tpl.width_px - sel.w
    if (mode === 'top') patch.y = 0
    if (mode === 'vcenter') patch.y = Math.round((tpl.height_px - sel.h) / 2)
    if (mode === 'bottom') patch.y = tpl.height_px - sel.h
    if (mode === 'fitw') { patch.x = 0; patch.w = tpl.width_px }
    updateField(sel.id, patch)
  }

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
    img.onload = () => {
      withHistory((t) => ({ ...t, background_url: data.publicUrl, width_px: img.width, height_px: img.height }))
      setMessage(`Background set — canvas resized to ${img.width}×${img.height} (matching the image).`)
    }
    img.src = data.publicUrl
  }

  /** Save the template and return its id (needed immediately by generate). */
  async function save(): Promise<string | null> {
    if (!eventId) return null
    setSaving(true)
    setMessage(null)
    const supabase = createClient()
    const payload = { ...tpl, event_id: eventId }
    const { data, error } = tpl.id
      ? await supabase.from('templates').update(payload).eq('id', tpl.id).select('id').single()
      : await supabase.from('templates').insert(payload).select('id').single()
    setSaving(false)
    if (error) {
      setMessage(error.message)
      return null
    }
    setTpl((t) => ({ ...t, id: data.id }))
    setDirty(false)
    if (eventId) { try { localStorage.removeItem(`ams:ticket-draft:${eventId}`) } catch { /* noop */ } }
    return data.id
  }

  async function saveAsCopy(global: boolean) {
    if (!eventId) return
    setSaving(true)
    const supabase = createClient()
    const payload = {
      ...tpl,
      id: undefined,
      event_id: global ? null : eventId,
      name: `${tpl.name}${global ? ' (global)' : ' (copy)'}`,
    }
    const { data, error } = await supabase.from('templates').insert(payload).select('id').single()
    setSaving(false)
    if (error) return setMessage(error.message)
    setTpl((t) => ({ ...t, id: data.id, event_id: payload.event_id, name: payload.name }))
    setDirty(false)
    setMessage(global ? 'Saved as a global template — every event can start from it.' : 'Saved as a copy — the original is untouched.')
  }

  async function openLibrary() {
    if (!eventId) return
    const supabase = createClient()
    const { data } = await supabase
      .from('templates')
      .select('*')
      .eq('kind', 'ticket')
      .is('deleted_at', null)
      .or(`event_id.eq.${eventId},event_id.is.null`)
      .order('updated_at', { ascending: false })
      .limit(50)
    setLibrary((data ?? []) as unknown as Template[])
    setLibOpen(true)
  }

  function applyTemplateFromLibrary(t: Template) {
    withHistory((cur) => ({
      ...cur,
      background_url: t.background_url,
      width_px: t.width_px,
      height_px: t.height_px,
      fields: (t.fields ?? []).map((f) => ({ ...f, id: f.id || newId() })),
    }))
    setLibOpen(false)
    setSelected(null)
    setMessage(`Loaded “${t.name}” into the editor${t.id === tpl.id ? '' : ' — saving updates YOUR template, not the source'}.`)
  }

  async function generateAll() {
    if (!eventId) return
    setGenerating(true)
    setMessage(null)
    let templateId: string | null = tpl.id ?? null
    if (!templateId) {
      templateId = await save()
      if (!templateId) {
        setGenerating(false)
        return
      }
    }
    const res = await fetch('/api/tickets/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ event_id: eventId, template_id: templateId }),
    })
    const json = (await res.json()) as { generated?: number; skipped?: number; error?: string; errors?: string[] }
    setGenerating(false)
    const skippedNote = json.skipped ? ` (${json.skipped} already had tickets — kept as-is)` : ''
    if (json.error) {
      setMessage(json.error)
      toast.error('Ticket generation failed', json.error)
    } else if (json.errors?.length) {
      const m = `Generated ${json.generated ?? 0} tickets, but some failed: ${json.errors.join('; ')}`
      setMessage(m)
      toast.error('Some tickets failed', `${json.generated ?? 0} generated, ${json.errors.length} failed.`)
    } else if (!json.generated && !json.skipped) {
      setMessage('No active registrations found for this event — add or import participants first.')
      toast.info('Nothing to generate', 'No active registrations yet — add or import participants first.')
    } else {
      const m = `Generated ${json.generated} new tickets with unique QR tokens${skippedNote}. Next: Email tickets → “Send to participants”.`
      setMessage(m)
      toast.success('Tickets generated', `${json.generated} new tickets with unique QR tokens${skippedNote}.`)
    }
    router.refresh()
  }

  // ---- pointer drag / resize --------------------------------------------
  type DragState = {
    id: string
    handle: string // '' = move, else n/s/e/w/ne/nw/se/sw
    startX: number
    startY: number
    orig: TemplateField
    scale: number
  }
  const dragRef = useRef<DragState | null>(null)
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] })
  const [readout, setReadout] = useState<string | null>(null)

  const snapValue = useCallback(
    (val: number, others: number[], threshold: number) => {
      if (!snapOn) return { val, guide: false }
      for (const o of others) {
        if (Math.abs(val - o) <= threshold) return { val: o, guide: true }
      }
      return { val: snapTo(val, 5), guide: false }
    },
    [snapOn]
  )

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>, f: TemplateField, handle: string) => {
      e.stopPropagation()
      const canvas = (e.currentTarget.closest('[data-canvas]') as HTMLElement) ?? undefined
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      dragRef.current = {
        id: f.id,
        handle,
        startX: e.clientX,
        startY: e.clientY,
        orig: { ...f },
        scale: tpl.width_px / rect.width,
      }
      setSelected(f.id)
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    [tpl.width_px]
  )

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = dragRef.current
      if (!d) return
      const dx = (e.clientX - d.startX) * d.scale
      const dy = (e.clientY - d.startY) * d.scale
      const o = d.orig
      const W = tpl.width_px
      const H = tpl.height_px
      const threshold = 6 * d.scale

      if (d.handle === '') {
        // ---- move with smart guides: canvas edges/centers + sibling edges/centers
        const siblings = tpl.fields.filter((f) => f.id !== d.id)
        const vTargets = [0, W, Math.round(W / 2), ...siblings.flatMap((f) => [f.x, f.x + Math.round(f.w / 2), f.x + f.w])]
        const hTargets = [0, H, Math.round(H / 2), ...siblings.flatMap((f) => [f.y, f.y + Math.round(f.h / 2), f.y + f.h])]
        const snapL = snapValue(o.x + dx, vTargets, threshold)
        const snapC = snapValue(o.x + dx + o.w / 2, vTargets, threshold)
        const snapR = snapValue(o.x + dx + o.w, vTargets, threshold)
        const snapT = snapValue(o.y + dy, hTargets, threshold)
        const snapM = snapValue(o.y + dy + o.h / 2, hTargets, threshold)
        const snapB = snapValue(o.y + dy + o.h, hTargets, threshold)
        // pick whichever edge snapped closest to the raw position
        const candsX = [
          { x: snapL.val, guide: snapL.guide ? snapL.val : null },
          { x: snapC.val - o.w / 2, guide: snapC.guide ? snapC.val : null },
          { x: snapR.val - o.w, guide: snapR.guide ? snapR.val : null },
        ]
        const candsY = [
          { y: snapT.val, guide: snapT.guide ? snapT.val : null },
          { y: snapM.val - o.h / 2, guide: snapM.guide ? snapM.val : null },
          { y: snapB.val - o.h, guide: snapB.guide ? snapB.val : null },
        ]
        const bx = candsX.reduce((a, b) => (Math.abs(b.x - (o.x + dx)) < Math.abs(a.x - (o.x + dx)) ? b : a))
        const by = candsY.reduce((a, b) => (Math.abs(b.y - (o.y + dy)) < Math.abs(a.y - (o.y + dy)) ? b : a))
        const x = Math.max(-Math.round(o.w * 0.5), Math.min(Math.round(bx.x), W - Math.round(o.w * 0.5)))
        const y = Math.max(-Math.round(o.h * 0.5), Math.min(Math.round(by.y), H - Math.round(o.h * 0.5)))
        const vGuides = candsX.filter((c) => c.guide !== null).map((c) => c.guide as number)
        const hGuides = candsY.filter((c) => c.guide !== null).map((c) => c.guide as number)
        setGuides({ v: vGuides, h: hGuides })
        setReadout(`x ${x} · y ${y}`)
        setTpl((t) => ({ ...t, fields: t.fields.map((f) => (f.id === d.id ? { ...f, x, y } : f)) }))
      } else {
        // ---- resize by handle
        let { x, y, w, h } = o
        if (d.handle.includes('e')) w = o.w + dx
        if (d.handle.includes('s')) h = o.h + dy
        if (d.handle.includes('w')) { w = o.w - dx; x = o.x + dx }
        if (d.handle.includes('n')) { h = o.h - dy; y = o.y + dy }
        if (o.type === 'qr') {
          // keep the QR square: grow/shrink both axes together
          const size = Math.max(Math.round(w), Math.round(h))
          if (d.handle.includes('w')) x = o.x + (o.w - size)
          if (d.handle.includes('n')) y = o.y + (o.h - size)
          w = size
          h = size
        }
        w = Math.max(12, Math.round(w))
        h = Math.max(12, Math.round(h))
        x = Math.round(x)
        y = Math.round(y)
        if (snapOn) { w = snapTo(w, 5); h = snapTo(h, 5); x = snapTo(x, 5); y = snapTo(y, 5) }
        setReadout(`${w} × ${h}`)
        setTpl((t) => ({ ...t, fields: t.fields.map((f) => (f.id === d.id ? { ...f, x, y, w, h } : f)) }))
      }
    },
    [tpl.width_px, tpl.height_px, tpl.fields, snapOn, snapValue]
  )

  const onPointerUp = useCallback(() => {
    const d = dragRef.current
    if (d) {
      dragRef.current = null
      setGuides({ v: [], h: [] })
      setReadout(null)
      // history snapshot = post-drag template with the dragged field rolled back
      // to its pre-drag position/size, i.e. the state BEFORE this drag
      pushHistory({
        ...tpl,
        fields: tpl.fields.map((f) => (f.id === d.id ? { ...d.orig } : f)),
      })
      setDirty(true)
    }
  }, [tpl, pushHistory])

  // ---- keyboard shortcuts -------------------------------------------------
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target as HTMLElement)?.isContentEditable) return
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        save()
        return
      }
      if (mod && e.key.toLowerCase() === 'd') {
        e.preventDefault()
        if (selected) duplicateField(selected)
        return
      }
      if (!selected) return
      if (e.key === 'Escape') { setSelected(null); return }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault()
        deleteField(selected)
        return
      }
      const step = e.shiftKey ? 10 : 1
      const f = tpl.fields.find((x) => x.id === selected)
      if (!f) return
      if (e.key === 'ArrowLeft') { e.preventDefault(); updateField(selected, { x: f.x - step }, true) }
      if (e.key === 'ArrowRight') { e.preventDefault(); updateField(selected, { x: f.x + step }, true) }
      if (e.key === 'ArrowUp') { e.preventDefault(); updateField(selected, { y: f.y - step }, true) }
      if (e.key === 'ArrowDown') { e.preventDefault(); updateField(selected, { y: f.y + step }, true) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, tpl, undo, redo])

  const displayW = `${Math.round(tpl.width_px * zoom)}px`

  const handles: { key: string; cls: string; cursor: string }[] = [
    { key: 'nw', cls: '-left-1 -top-1', cursor: 'nwse-resize' },
    { key: 'n', cls: 'left-1/2 -top-1 -translate-x-1/2', cursor: 'ns-resize' },
    { key: 'ne', cls: '-right-1 -top-1', cursor: 'nesw-resize' },
    { key: 'e', cls: '-right-1 top-1/2 -translate-y-1/2', cursor: 'ew-resize' },
    { key: 'se', cls: '-right-1 -bottom-1', cursor: 'nwse-resize' },
    { key: 's', cls: 'left-1/2 -bottom-1 -translate-x-1/2', cursor: 'ns-resize' },
    { key: 'sw', cls: '-left-1 -bottom-1', cursor: 'nesw-resize' },
    { key: 'w', cls: '-left-1 top-1/2 -translate-y-1/2', cursor: 'ew-resize' },
  ]

  return (
    <>
      <PageHeader
        title="Ticket builder"
        description="Upload a design, drag fields into place, preview with sample data, then generate personalized tickets with unique QR codes."
        actions={
          <>
            <Button variant="secondary" onClick={openLibrary} disabled={!eventId}>
              <Library className="h-4 w-4" aria-hidden /> Template library
            </Button>
            <Button
              variant="secondary"
              onClick={async () => {
                const id = await save()
                if (id) setMessage('Template saved.')
              }}
              disabled={saving || !eventId}
            >
              <Save className="h-4 w-4" aria-hidden /> {saving ? 'Saving…' : 'Save template'}
            </Button>
            <Button onClick={generateAll} disabled={generating || !eventId}>
              <Wand2 className="h-4 w-4" aria-hidden /> {generating ? 'Generating…' : 'Generate all tickets'}
            </Button>
          </>
        }
      />

      <div className="glass mb-4 p-3 text-sm text-[var(--muted-foreground)]">
        <span className="font-medium text-[var(--foreground)]">How it works:</span>{' '}
        drag fields with mouse or finger, use the corner handles to resize (QR stays square), nudge with arrow keys
        (Shift = 10px), <kbd className="rounded bg-[rgb(var(--surface))] px-1">Ctrl</kbd>+<kbd className="rounded bg-[rgb(var(--surface))] px-1">Z</kbd> to undo.
        Then: 1) Save template → 2) Generate all tickets → 3) <strong>Email tickets → “Send to participants”</strong>.
        {dirty ? <span className="ml-2 font-medium text-[var(--warning)]">● unsaved changes (draft kept in this browser)</span> : null}
      </div>

      {draft ? (
        <div role="status" className="glass mb-4 flex flex-wrap items-center gap-3 p-3 text-sm">
          <span>Found an unsaved draft from {new Date(draft.savedAt).toLocaleString()}.</span>
          <Button
            size="sm"
            onClick={() => {
              setTpl(draft.tpl)
              setDraft(null)
              if (eventId) { try { localStorage.removeItem(`ams:ticket-draft:${eventId}`) } catch { /* noop */ } }
              setDirty(true)
            }}
          >
            Restore draft
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setDraft(null)
              if (eventId) { try { localStorage.removeItem(`ams:ticket-draft:${eventId}`) } catch { /* noop */ } }
            }}
          >
            Discard
          </Button>
        </div>
      ) : null}

      {message ? (
        <p role="status" className="glass mb-4 p-3 text-sm">
          {message}
        </p>
      ) : null}

      {/* ---------------- toolbar ---------------- */}
      <div className="glass mb-4 flex flex-wrap items-center gap-1.5 p-2">
        <input
          type="file"
          accept="image/png,image/jpeg"
          id="bg-upload"
          className="sr-only"
          onChange={(e) => e.target.files?.[0] && uploadBackground(e.target.files[0])}
        />
        <Button variant="secondary" size="sm" onClick={() => document.getElementById('bg-upload')?.click()}>
          Upload background
        </Button>
        <Button variant="secondary" size="sm" onClick={() => addField('text')}>
          <Type className="h-4 w-4" aria-hidden /> Add text
        </Button>
        <Button variant="secondary" size="sm" onClick={() => addField('qr')}>
          <QrCode className="h-4 w-4" aria-hidden /> Add QR
        </Button>
        <span className="mx-1 h-6 w-px bg-[rgb(var(--border))]" aria-hidden />
        <Button variant="ghost" size="sm" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)" aria-label="Undo">
          <Undo2 className="h-4 w-4" aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Shift+Z)" aria-label="Redo">
          <Redo2 className="h-4 w-4" aria-hidden />
        </Button>
        <span className="mx-1 h-6 w-px bg-[rgb(var(--border))]" aria-hidden />
        <Button
          variant={snapOn ? 'primary' : 'ghost'}
          size="sm"
          onClick={() => setSnapOn((v) => !v)}
          title="Snap to guides & grid"
          aria-pressed={snapOn}
        >
          <Magnet className="h-4 w-4" aria-hidden /> Snap
        </Button>
        <Button
          variant={gridOn ? 'primary' : 'ghost'}
          size="sm"
          onClick={() => setGridOn((v) => !v)}
          title="Show grid"
          aria-pressed={gridOn}
        >
          <Grid3x3 className="h-4 w-4" aria-hidden /> Grid
        </Button>
        <Button
          variant={showSample ? 'primary' : 'ghost'}
          size="sm"
          onClick={() => setShowSample((v) => !v)}
          title="Preview with realistic sample data"
          aria-pressed={showSample}
        >
          <FlaskConical className="h-4 w-4" aria-hidden /> Sample data
        </Button>
        <span className="mx-1 h-6 w-px bg-[rgb(var(--border))]" aria-hidden />
        <Button variant="ghost" size="sm" onClick={() => setZoom((z) => Math.max(0.25, +(z - 0.25).toFixed(2)))} title="Zoom out" aria-label="Zoom out">
          <ZoomOut className="h-4 w-4" aria-hidden />
        </Button>
        <span className="w-14 text-center text-xs tabular-nums text-[var(--muted-foreground)]" aria-live="polite">
          {Math.round(zoom * 100)}%
        </span>
        <Button variant="ghost" size="sm" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} title="Zoom in" aria-label="Zoom in">
          <ZoomIn className="h-4 w-4" aria-hidden />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setZoom(1)} title="Fit width" aria-label="Fit width">
          <Maximize className="h-4 w-4" aria-hidden />
        </Button>
        <span className="ml-auto text-xs text-[var(--muted-foreground)]">
          Canvas {tpl.width_px}×{tpl.height_px}px
        </span>
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* ---------------- canvas ---------------- */}
        <div className="glass p-4">
          <div className="max-h-[70vh] overflow-auto rounded-xl bg-[repeating-conic-gradient(rgb(var(--border)/0.25)_0%_25%,transparent_0%_50%)] bg-[length:20px_20px] p-4">
            <div
              data-canvas
              role="application"
              aria-label="Ticket design canvas"
              tabIndex={0}
              className="relative mx-auto touch-none select-none rounded-lg border border-[rgb(var(--border))] bg-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--primary)]"
              style={{ width: displayW, aspectRatio: `${tpl.width_px} / ${tpl.height_px}`, containerType: 'inline-size' }}
              onPointerDown={() => setSelected(null)}
            >
              {tpl.background_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={tpl.background_url} alt="Ticket background" className="pointer-events-none absolute inset-0 h-full w-full object-fill" draggable={false} />
              ) : (
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-br from-slate-100 to-slate-200" />
              )}
              {gridOn ? (
                <div
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundImage:
                      'linear-gradient(rgb(0 0 0/0.08) 1px, transparent 1px), linear-gradient(90deg, rgb(0 0 0/0.08) 1px, transparent 1px)',
                    backgroundSize: `${(20 / tpl.width_px) * 100}% ${(20 / tpl.height_px) * 100}%`,
                  }}
                  aria-hidden
                />
              ) : null}

              {tpl.fields.map((f) => {
                const isSel = f.id === selected
                return (
                  <div
                    key={f.id}
                    role="button"
                    tabIndex={-1}
                    aria-label={`${f.type === 'qr' ? 'QR code' : `Text ${f.placeholder}`} — drag to move, handles to resize`}
                    className={`absolute cursor-move ${isSel ? 'z-20' : 'z-10'} ${isSel ? 'outline-2 outline-[var(--primary)]' : 'hover:outline-1 hover:outline-dashed hover:outline-[var(--primary)]'}`}
                    style={{
                      left: `${(f.x / tpl.width_px) * 100}%`,
                      top: `${(f.y / tpl.height_px) * 100}%`,
                      width: `${(f.w / tpl.width_px) * 100}%`,
                      height: `${(f.h / tpl.height_px) * 100}%`,
                    }}
                    onPointerDown={(e) => onPointerDown(e, f, '')}
                    onPointerMove={onPointerMove}
                    onPointerUp={onPointerUp}
                    onPointerCancel={onPointerUp}
                  >
                    {f.type === 'qr' ? (
                      qrSample ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={qrSample} alt="" className="pointer-events-none h-full w-full object-contain" draggable={false} />
                      ) : null
                    ) : (
                      <span
                        className="pointer-events-none flex h-full w-full items-center overflow-hidden leading-none"
                        style={{
                          fontSize: `${(f.font_size / tpl.width_px) * 100}cqw`,
                          color: f.color,
                          fontWeight: f.bold ? 700 : 400,
                          fontStyle: f.italic ? 'italic' : 'normal',
                          fontFamily: FONT_CSS[f.font_family ?? 'helvetica'],
                          justifyContent: f.align,
                          textAlign: f.align,
                        }}
                      >
                        {previewText(f)}
                      </span>
                    )}
                    {isSel
                      ? handles.map((h) => (
                          <span
                            key={h.key}
                            data-handle={h.key}
                            role="presentation"
                            className={`absolute h-3 w-3 rounded-sm border-2 border-white bg-[var(--primary)] ${h.cls}`}
                            style={{ cursor: h.cursor }}
                            onPointerDown={(e) => onPointerDown(e, f, h.key)}
                          />
                        ))
                      : null}
                  </div>
                )
              })}

              {/* smart guides */}
              {guides.v.map((x, i) => (
                <div key={`v${i}`} className="pointer-events-none absolute top-0 z-30 h-full w-px bg-[var(--danger)]" style={{ left: `${(x / tpl.width_px) * 100}%` }} aria-hidden />
              ))}
              {guides.h.map((y, i) => (
                <div key={`h${i}`} className="pointer-events-none absolute left-0 z-30 h-px w-full bg-[var(--danger)]" style={{ top: `${(y / tpl.height_px) * 100}%` }} aria-hidden />
              ))}

              {readout ? (
                <div className="pointer-events-none absolute bottom-2 left-1/2 z-30 -translate-x-1/2 rounded-full bg-[rgb(var(--surface))]/95 px-3 py-1 text-xs tabular-nums shadow">
                  {readout}
                </div>
              ) : null}
            </div>
          </div>
          <p className="mt-3 text-xs text-[var(--muted-foreground)]">
            Drag to move · handles to resize (QR stays square) · arrows to nudge · Shift+arrows for 10px ·
            Delete removes · Ctrl+D duplicates · Ctrl+Z undo. Fields snap to edges, centers and each other.
          </p>
        </div>

        {/* ---------------- right panel ---------------- */}
        <div className="space-y-4">
          {/* field properties */}
          <div className="glass space-y-4 p-4">
            <h2 className="font-semibold">
              Field properties {sel ? <span className="text-xs font-normal text-[var(--muted-foreground)]">({sel.type === 'qr' ? 'QR code' : sel.placeholder})</span> : null}
            </h2>
            {sel ? (
              <>
                <div className="flex flex-wrap gap-1.5">
                  <Button variant="ghost" size="sm" title="Bring to front" aria-label="Bring to front" onClick={() => bringToEnd(sel.id, true)}><BringToFront className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Send to back" aria-label="Send to back" onClick={() => bringToEnd(sel.id, false)}><SendToBack className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Duplicate (Ctrl+D)" aria-label="Duplicate field" onClick={() => duplicateField(sel.id)}><Copy className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Delete (Del)" aria-label="Delete field" onClick={() => deleteField(sel.id)}><Trash2 className="h-4 w-4" aria-hidden /></Button>
                </div>
                {/* alignment */}
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Align to canvas">
                  <Button variant="ghost" size="sm" title="Align left" aria-label="Align left" onClick={() => alignField('left')}><AlignLeft className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Center horizontally" aria-label="Center horizontally" onClick={() => alignField('hcenter')}><AlignCenterHorizontal className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Align right" aria-label="Align right" onClick={() => alignField('right')}><AlignRight className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Align top" aria-label="Align top" onClick={() => alignField('top')}><AlignStartVertical className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Center vertically" aria-label="Center vertically" onClick={() => alignField('vcenter')}><AlignCenterVertical className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Align bottom" aria-label="Align bottom" onClick={() => alignField('bottom')}><AlignEndHorizontal className="h-4 w-4" aria-hidden /></Button>
                  <Button variant="ghost" size="sm" title="Match canvas width" aria-label="Match canvas width" onClick={() => alignField('fitw')}><StretchHorizontal className="h-4 w-4" aria-hidden /></Button>
                </div>

                {sel.type === 'text' ? (
                  <Field label="Data" htmlFor="f-ph" hint="Connected to each participant's registration data">
                    <Select id="f-ph" value={sel.placeholder} onChange={(e) => updateField(sel.id, { placeholder: e.target.value })}>
                      {placeholderOptions.map((p) => (
                        <option key={p} value={p}>{p}</option>
                      ))}
                    </Select>
                  </Field>
                ) : null}

                <div className="grid grid-cols-2 gap-3">
                  <Field label="X (px)" htmlFor="f-x"><Input id="f-x" type="number" value={sel.x} onChange={(e) => updateField(sel.id, { x: +e.target.value }, true)} /></Field>
                  <Field label="Y (px)" htmlFor="f-y"><Input id="f-y" type="number" value={sel.y} onChange={(e) => updateField(sel.id, { y: +e.target.value }, true)} /></Field>
                  <Field label="Width (px)" htmlFor="f-w"><Input id="f-w" type="number" value={sel.w} onChange={(e) => updateField(sel.id, { w: Math.max(1, +e.target.value) }, true)} /></Field>
                  <Field label="Height (px)" htmlFor="f-h"><Input id="f-h" type="number" value={sel.h} onChange={(e) => updateField(sel.id, { h: Math.max(1, +e.target.value) }, true)} /></Field>
                </div>

                {sel.type === 'text' ? (
                  <>
                    <div className="grid grid-cols-2 gap-3">
                      <Field label="Font" htmlFor="f-ff">
                        <Select id="f-ff" value={sel.font_family ?? 'helvetica'} onChange={(e) => updateField(sel.id, { font_family: e.target.value as 'helvetica' | 'times' | 'courier' })}>
                          <option value="helvetica">Helvetica / Sans</option>
                          <option value="times">Times / Serif</option>
                          <option value="courier">Courier / Mono</option>
                        </Select>
                      </Field>
                      <Field label={`Size — ${sel.font_size}px`} htmlFor="f-fs">
                        <input
                          id="f-fs"
                          type="range"
                          min={6}
                          max={200}
                          value={sel.font_size}
                          className="mt-2 w-full accent-[var(--primary)]"
                          onChange={(e) => updateField(sel.id, { font_size: +e.target.value }, true)}
                        />
                      </Field>
                    </div>
                    <Field label="Text color" htmlFor="f-color"><Input id="f-color" type="color" value={sel.color} className="h-11 p-1" onChange={(e) => updateField(sel.id, { color: e.target.value }, true)} /></Field>
                    <div className="flex items-center gap-4">
                      <div className="flex gap-1" role="group" aria-label="Text alignment">
                        {(['left', 'center', 'right'] as const).map((a) => (
                          <Button
                            key={a}
                            variant={sel.align === a ? 'primary' : 'ghost'}
                            size="sm"
                            onClick={() => updateField(sel.id, { align: a })}
                            aria-pressed={sel.align === a}
                          >
                            {a === 'left' ? '⬅' : a === 'center' ? '⬌' : '➡'}
                          </Button>
                        ))}
                      </div>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={sel.bold ?? false} onChange={(e) => updateField(sel.id, { bold: e.target.checked })} /> Bold
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input type="checkbox" checked={sel.italic ?? false} onChange={(e) => updateField(sel.id, { italic: e.target.checked })} /> Italic
                      </label>
                    </div>
                  </>
                ) : null}
              </>
            ) : (
              <p className="text-sm text-[var(--muted-foreground)]">
                Select a field on the canvas (or in Layers below) to edit its position, size and typography.
              </p>
            )}
          </div>

          {/* layers */}
          <div className="glass p-4">
            <h2 className="flex items-center gap-2 font-semibold"><Layers className="h-4 w-4" aria-hidden /> Layers</h2>
            <p className="mt-1 text-xs text-[var(--muted-foreground)]">Top of the list renders in front.</p>
            <ul className="mt-3 space-y-1">
              {[...tpl.fields].reverse().map((f) => (
                <li
                  key={f.id}
                  className={`flex items-center gap-1.5 rounded-lg border p-2 text-sm ${f.id === selected ? 'border-[var(--primary)] bg-[rgb(var(--surface))]' : 'border-[rgb(var(--border))]'}`}
                >
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left"
                    onClick={() => setSelected(f.id)}
                    title={f.type === 'qr' ? 'QR code' : f.placeholder}
                  >
                    {f.type === 'qr' ? <QrCode className="mr-1.5 inline h-3.5 w-3.5" aria-hidden /> : <Type className="mr-1.5 inline h-3.5 w-3.5" aria-hidden />}
                    {f.type === 'qr' ? 'QR code' : previewText(f)}
                  </button>
                  <button type="button" aria-label="Move up" title="Move up" className="rounded p-1 hover:bg-[rgb(var(--surface))]" onClick={() => reorderField(f.id, 1)}><ChevronUp className="h-3.5 w-3.5" aria-hidden /></button>
                  <button type="button" aria-label="Move down" title="Move down" className="rounded p-1 hover:bg-[rgb(var(--surface))]" onClick={() => reorderField(f.id, -1)}><ChevronDown className="h-3.5 w-3.5" aria-hidden /></button>
                  <button type="button" aria-label="Duplicate" title="Duplicate" className="rounded p-1 hover:bg-[rgb(var(--surface))]" onClick={() => duplicateField(f.id)}><Copy className="h-3.5 w-3.5" aria-hidden /></button>
                  <button type="button" aria-label="Delete" title="Delete" className="rounded p-1 hover:bg-[rgb(var(--surface))] hover:text-[var(--danger)]" onClick={() => deleteField(f.id)}><Trash2 className="h-3.5 w-3.5" aria-hidden /></button>
                </li>
              ))}
              {tpl.fields.length === 0 ? <li className="p-2 text-sm text-[var(--muted-foreground)]">No fields yet — add text or a QR above.</li> : null}
            </ul>
          </div>

          {/* template settings */}
          <div className="glass space-y-4 p-4">
            <h2 className="font-semibold">Template</h2>
            <Field label="Name" htmlFor="t-name"><Input id="t-name" value={tpl.name} onChange={(e) => { setTpl({ ...tpl, name: e.target.value }); setDirty(true) }} /></Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Canvas width" htmlFor="t-w">
                <Input id="t-w" type="number" min={100} max={4000} value={tpl.width_px} onChange={(e) => setTpl({ ...tpl, width_px: Math.min(4000, Math.max(100, +e.target.value || 100)) })} />
              </Field>
              <Field label="Canvas height" htmlFor="t-h">
                <Input id="t-h" type="number" min={100} max={4000} value={tpl.height_px} onChange={(e) => setTpl({ ...tpl, height_px: Math.min(4000, Math.max(100, +e.target.value || 100)) })} />
              </Field>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => saveAsCopy(false)} disabled={saving}>Save as copy</Button>
              {isSysAdmin ? (
                <Button variant="secondary" size="sm" onClick={() => saveAsCopy(true)} disabled={saving}>Save as global</Button>
              ) : null}
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              “Save as copy” keeps the original; “Save as global” (system admins) makes it a starting point for every event.
            </p>
          </div>
        </div>
      </div>

      {/* ---------------- template library dialog ---------------- */}
      <Dialog open={libOpen} onClose={() => setLibOpen(false)} title="Template library" wide>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto">
          {library.length === 0 ? (
            <p className="p-4 text-sm text-[var(--muted-foreground)]">No saved ticket templates yet — build one and save it.</p>
          ) : (
            library.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-[rgb(var(--border))] p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{t.name}</p>
                  <p className="text-xs text-[var(--muted-foreground)]">
                    {t.width_px}×{t.height_px}px · {(t.fields ?? []).length} fields · {t.event_id ? 'this event' : 'global'}
                    {t.id === tpl.id ? ' · currently in use' : ''}
                  </p>
                </div>
                <Button size="sm" onClick={() => applyTemplateFromLibrary(t)}>Use design</Button>
              </div>
            ))
          )}
        </div>
        <p className="mt-3 text-xs text-[var(--muted-foreground)]">
          Loading a design copies its background, canvas size and fields into the editor — saving keeps your own template separate.
        </p>
      </Dialog>
    </>
  )
}
