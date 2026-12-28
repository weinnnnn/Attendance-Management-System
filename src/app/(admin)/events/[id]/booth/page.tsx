'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, CameraOff, Download, ImagePlus, Play, Plus, RotateCcw, Save, SwitchCamera, Trash2, Type } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { PageHeader, Field } from '@/components/ui/primitives'
import { Input, Select } from '@/components/ui/form'
import { fmtDate } from '@/lib/utils'
import type { TemplateField } from '@/lib/schemas'
import {
  BOOMERANG_FRAMES,
  BOOMERANG_INTERVAL_MS,
  boothFontCss,
  boothText,
  buildBoomerangSequence,
  coverFit,
  frameDelayMs,
} from '@/lib/booth'
import {
  addLocalShot,
  loadLocalShots,
  loadLocalTemplates,
  mergeShots,
  upsertLocalTemplate,
} from '@/lib/booth-storage'

interface BoothTemplate {
  id?: string
  kind: 'booth'
  name: string
  event_id: string | null
  background_url: string | null
  width_px: number
  height_px: number
  fields: TemplateField[]
}

interface PhotoContent { kind: 'photo'; src: string }
interface BoomContent { kind: 'boomerang'; frames: string[] }
type SlotContent = PhotoContent | BoomContent

interface ShotRow { id: string; kind: string; frames: number; public_url: string; created_at: string }

interface FlyAnim {
  src: string
  from: { x: number; y: number; w: number; h: number }
  to: { x: number; y: number; w: number; h: number }
  started: boolean
}

const FONT_OPTIONS = [
  { value: 'helvetica', label: 'Helvetica / Sans' },
  { value: 'times', label: 'Times / Serif' },
  { value: 'courier', label: 'Courier / Mono' },
]

/** Output GIFs are downscaled to this width (keeps encode fast, files small). */
const GIF_WIDTH_MAX = 640

const DEFAULT_FIELDS: TemplateField[] = [
  { id: 'bt1', type: 'text', placeholder: '{{event_name}}', x: 60, y: 40, w: 880, h: 100, font_size: 44, color: '#111111', align: 'center', bold: true, italic: false, font_family: 'helvetica' },
  { id: 'bp1', type: 'photo', placeholder: 'photo', x: 70, y: 180, w: 400, h: 520, font_size: 16, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica' },
  { id: 'bp2', type: 'photo', placeholder: 'photo', x: 530, y: 180, w: 400, h: 520, font_size: 16, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica' },
]

const imageCache = new Map<string, HTMLImageElement>()

function loadImage(src: string): Promise<HTMLImageElement> {
  const cached = imageCache.get(src)
  if (cached) return Promise.resolve(cached)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => { imageCache.set(src, img); resolve(img) }
    img.onerror = () => reject(new Error('image failed to load'))
    img.src = src
  })
}

/** Live boomerang preview inside a template slot — forward, then reverse. */
function BoomerangImg({ frames }: { frames: string[] }) {
  const seq = useMemo(() => buildBoomerangSequence(frames), [frames])
  const [i, setI] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setI((v) => (v + 1) % seq.length), frameDelayMs(frames.length))
    return () => clearInterval(t)
  }, [seq.length, frames.length])
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={seq[i] ?? frames[0]} alt="" className="h-full w-full object-cover" />
}

export default function BoothPage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [eventData, setEventData] = useState<Record<string, string>>({})
  const [phase, setPhase] = useState<'setup' | 'session'>('setup')
  const [savedTemplates, setSavedTemplates] = useState<BoothTemplate[]>([])
  const [tpl, setTpl] = useState<BoothTemplate>({
    kind: 'booth',
    name: 'Booth template',
    event_id: null,
    background_url: null,
    width_px: 1000,
    height_px: 1400,
    fields: DEFAULT_FIELDS,
  })
  const [selected, setSelected] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  // session state
  const [slotContent, setSlotContent] = useState<Record<string, SlotContent>>({})
  const slotContentRef = useRef<Record<string, SlotContent>>({})
  const [flying, setFlying] = useState<FlyAnim | null>(null)
  const [justFilled, setJustFilled] = useState<string | null>(null)
  const [capturing, setCapturing] = useState(false)
  const [camOn, setCamOn] = useState(false)
  const [camError, setCamError] = useState<string | null>(null)
  const [facing, setFacing] = useState<'user' | 'environment'>('user')
  const [mirror, setMirror] = useState(true)
  const [savingSet, setSavingSet] = useState(false)
  const [sessionMsg, setSessionMsg] = useState<string | null>(null)
  const [shots, setShots] = useState<ShotRow[]>([])
  /** null = still probing; false = migration 0004 not applied yet (local-first mode) */
  const [dbBooth, setDbBooth] = useState<boolean | null>(null)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const cameraBoxRef = useRef<HTMLDivElement | null>(null)
  const slotRefs = useRef<Map<string, HTMLDivElement>>(new Map())
  const streamRef = useRef<MediaStream | null>(null)

  const photoSlots = useMemo(() => tpl.fields.filter((f) => f.type === 'photo'), [tpl.fields])
  const filledCount = photoSlots.filter((f) => slotContent[f.id]).length

  // ---- load event + probe booth DB support + saved templates ---------------
  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: event } = await supabase
        .from('events')
        .select('name, start_at, venue, timezone')
        .eq('id', p.id)
        .single()
      if (event) {
        setEventData({
          event_name: event.name ?? '',
          event_date: event.start_at ? fmtDate(event.start_at, event.timezone) : '',
          event_venue: event.venue ?? '',
        })
      }

      // Probe the booth DB objects (enum value + table). Any error (enum
      // missing / table missing / no access) → keep working local-first.
      const [tplProbe, shotsProbe] = await Promise.all([
        supabase.from('templates').select('id', { head: true, count: 'exact' }).eq('kind', 'booth').limit(1),
        supabase.from('booth_shots').select('id', { head: true, count: 'exact' }).limit(1),
      ])
      const dbOk = !tplProbe.error && !shotsProbe.error
      setDbBooth(dbOk)

      if (dbOk) {
        const { data: tpls } = await supabase
          .from('templates')
          .select('*')
          .eq('kind', 'booth')
          .or(`event_id.eq.${p.id},event_id.is.null`)
          .is('deleted_at', null)
          .order('updated_at', { ascending: false })
        if (tpls?.length) {
          setSavedTemplates(tpls as unknown as BoothTemplate[])
          setTpl({ ...(tpls[0] as unknown as BoothTemplate) })
        }
      } else {
        const local = loadLocalTemplates(p.id)
        if (local.length) {
          setSavedTemplates(local as unknown as BoothTemplate[])
          setTpl({ ...(local[0] as unknown as BoothTemplate) })
        }
      }

      // Gallery: merge DB rows (if the table is usable) with this device's rows.
      const localShots = loadLocalShots(p.id)
      if (dbOk) {
        const { data: shotRows } = await supabase
          .from('booth_shots')
          .select('id, kind, frames, public_url, created_at')
          .eq('event_id', p.id)
          .order('created_at', { ascending: false })
          .limit(24)
        setShots(mergeShots((shotRows ?? []) as unknown as ShotRow[], localShots as unknown as ShotRow[]))
      } else {
        setShots(localShots as unknown as ShotRow[])
      }
    })
  }, [params])

  const sel = tpl.fields.find((f) => f.id === selected) ?? null

  const updateField = useCallback(
    (id: string, patch: Partial<TemplateField>) =>
      setTpl((t) => ({ ...t, fields: t.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) })),
    []
  )

  // ---- camera lifecycle ---------------------------------------------------
  useEffect(() => {
    if (phase !== 'session') return
    let cancelled = false
    ;(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current = stream
        if (videoRef.current) {
          videoRef.current.srcObject = stream
          await videoRef.current.play().catch(() => {})
        }
        setCamOn(true)
        setCamError(null)
      } catch (e) {
        setCamOn(false)
        setCamError(
          (e as Error).name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in the browser, then switch camera or reload.'
            : 'No camera was found on this device.'
        )
      }
    })()
    return () => {
      cancelled = true
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
      setCamOn(false)
    }
  }, [phase, facing])

  // ---- template editing (setup phase) -------------------------------------
  async function uploadBackground(file: File) {
    if (!eventId) return
    if (!/^image\/(png|jpe?g)$/.test(file.type)) return setMessage('Background must be PNG or JPG')
    if (file.size > 8 * 1024 * 1024) return setMessage('Background must be under 8 MB')
    const supabase = createClient()
    const path = `booth-bg/${eventId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.-]/g, '')}`
    const { error } = await supabase.storage.from('templates').upload(path, file, { contentType: file.type })
    if (error) return setMessage(error.message)
    const { data } = supabase.storage.from('templates').getPublicUrl(path)
    const img = new Image()
    img.onload = () => setTpl((t) => ({ ...t, background_url: data.publicUrl, width_px: img.width, height_px: img.height }))
    img.src = data.publicUrl
    setMessage(null)
  }

  /** Save the booth template and return its id (DB when available, else this device). */
  async function save(): Promise<string | null> {
    if (!eventId) return null
    setSaving(true)
    setMessage(null)
    if (!dbBooth) {
      const stored = upsertLocalTemplate(eventId, tpl as unknown as Parameters<typeof upsertLocalTemplate>[1])
      setTpl((t) => ({ ...t, id: stored.id }))
      setSavedTemplates((list) => [stored as unknown as BoothTemplate, ...list.filter((x) => x.id !== stored.id)])
      setSaving(false)
      return stored.id ?? null
    }
    const supabase = createClient()
    const payload = { ...tpl, event_id: eventId }
    const { data, error } = tpl.id
      ? await supabase.from('templates').update(payload).eq('id', tpl.id).select('id, name').single()
      : await supabase.from('templates').insert(payload).select('id, name').single()
    setSaving(false)
    if (error) {
      setMessage(error.message)
      return null
    }
    setTpl((t) => ({ ...t, id: data.id }))
    setSavedTemplates((list) => {
      const rest = list.filter((x) => x.id !== data.id)
      return [{ ...tpl, id: data.id }, ...rest]
    })
    return data.id
  }

  function addField(type: 'text' | 'photo') {
    const f: TemplateField = {
      id: `f${Date.now()}`,
      type,
      placeholder: type === 'photo' ? 'photo' : 'Caption',
      x: 60, y: 900, w: type === 'photo' ? 320 : 400, h: type === 'photo' ? 400 : 60,
      font_size: 28, color: '#111111', align: 'center', bold: false, italic: false, font_family: 'helvetica',
    }
    setTpl((t) => ({ ...t, fields: [...t.fields, f] }))
    setSelected(f.id)
  }

  // drag to reposition + corner handle to resize (same gestures as the ticket builder)
  const dragRef = useRef<{ id: string; mode: 'move' | 'resize'; startX: number; startY: number; origX: number; origY: number; origW: number; origH: number; scale: { x: number; y: number } } | null>(null)

  const onFieldPointerDown = useCallback(
    (e: React.PointerEvent<HTMLButtonElement>, f: TemplateField) => {
      const canvas = e.currentTarget.parentElement
      if (!canvas) return
      const rect = canvas.getBoundingClientRect()
      dragRef.current = {
        id: f.id,
        mode: (e.target as HTMLElement).dataset?.resize === '1' ? 'resize' : 'move',
        startX: e.clientX,
        startY: e.clientY,
        origX: f.x, origY: f.y, origW: f.w, origH: f.h,
        scale: { x: tpl.width_px / rect.width, y: tpl.height_px / rect.height },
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
      const snap = (v: number) => Math.max(0, Math.round(v / 5) * 5)
      if (d.mode === 'resize') {
        updateField(d.id, { w: Math.max(10, snap(d.origW + dx)), h: Math.max(10, snap(d.origH + dy)) })
      } else {
        updateField(d.id, { x: snap(d.origX + dx), y: snap(d.origY + dy) })
      }
    },
    [updateField]
  )

  const onFieldPointerUp = useCallback(() => { dragRef.current = null }, [])

  // ---- capture & boomerang ------------------------------------------------
  function grabFrame(): string | null {
    const v = videoRef.current
    if (!v || !v.videoWidth) return null
    const canvas = document.createElement('canvas')
    const w = 720
    canvas.width = w
    canvas.height = Math.round((v.videoHeight / v.videoWidth) * w)
    const ctx = canvas.getContext('2d')!
    if (mirror) {
      ctx.translate(canvas.width, 0)
      ctx.scale(-1, 1)
    }
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/jpeg', 0.85)
  }

  function nextEmptySlot(): TemplateField | null {
    return photoSlots.find((f) => !slotContentRef.current[f.id]) ?? null
  }

  /** Animate the captured frame falling from the camera panel into its slot. */
  function fly(src: string, fieldId: string, commit: () => void) {
    const slotEl = slotRefs.current.get(fieldId)
    const camEl = cameraBoxRef.current
    if (!slotEl || !camEl) { commit(); return }
    const to = slotEl.getBoundingClientRect()
    const from = camEl.getBoundingClientRect()
    setFlying({
      src,
      from: { x: from.x + from.width * 0.35, y: from.y + from.height * 0.3, w: from.width * 0.3, h: from.height * 0.3 },
      to: { x: to.x, y: to.y, w: to.width, h: to.height },
      started: false,
    })
    requestAnimationFrame(() => requestAnimationFrame(() => setFlying((f) => (f ? { ...f, started: true } : f))))
    setTimeout(() => { setFlying(null); commit() }, 730)
  }

  function commitSlot(fieldId: string, content: SlotContent) {
    const next = { ...slotContentRef.current, [fieldId]: content }
    slotContentRef.current = next
    setSlotContent(next)
    setJustFilled(fieldId)
    if (photoSlots.every((f) => next[f.id])) void saveSet(next)
  }

  function takePhoto() {
    if (capturing) return
    const field = nextEmptySlot()
    if (!field) return setSessionMsg('All slots are filled — tap “New set” to continue.')
    const src = grabFrame()
    if (!src) return setSessionMsg('Camera not ready yet — give it a second.')
    setSessionMsg(null)
    fly(src, field.id, () => commitSlot(field.id, { kind: 'photo', src }))
  }

  function captureBoomerang() {
    if (capturing) return
    const field = nextEmptySlot()
    if (!field) return setSessionMsg('All slots are filled — tap “New set” to continue.')
    const frames: string[] = []
    setCapturing(true)
    setSessionMsg(null)
    const timer = setInterval(() => {
      const frame = grabFrame()
      if (frame) frames.push(frame)
      if (frames.length >= BOOMERANG_FRAMES) {
        clearInterval(timer)
        setCapturing(false)
        fly(frames[0], field.id, () => commitSlot(field.id, { kind: 'boomerang', frames }))
      }
    }, BOOMERANG_INTERVAL_MS)
  }

  function newSet() {
    slotContentRef.current = {}
    setSlotContent({})
    setJustFilled(null)
    setSessionMsg(null)
  }

  // ---- output compositing --------------------------------------------------
  async function renderFrameCanvas(content: Record<string, SlotContent>, tick: number | null, scale = 1): Promise<HTMLCanvasElement> {
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(tpl.width_px * scale))
    canvas.height = Math.max(1, Math.round(tpl.height_px * scale))
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    if (tpl.background_url) {
      try {
        ctx.drawImage(await loadImage(tpl.background_url), 0, 0, canvas.width, canvas.height)
      } catch { /* CORS hiccup — keep white background */ }
    }
    for (const f of tpl.fields) {
      if (f.type !== 'photo') continue
      const c = content[f.id]
      if (!c) continue
      const src = c.kind === 'photo' ? c.src : buildBoomerangSequence(c.frames)[tick === null ? 0 : tick % buildBoomerangSequence(c.frames).length]
      if (!src) continue
      try {
        const img = await loadImage(src)
        const dw = f.w * scale
        const dh = f.h * scale
        const r = coverFit(img.width, img.height, dw, dh)
        ctx.drawImage(img, f.x * scale + r.x, f.y * scale + r.y, r.w, r.h)
      } catch { /* skip broken frame */ }
    }
    for (const f of tpl.fields) {
      if (f.type !== 'text') continue
      ctx.font = `${f.italic ? 'italic ' : ''}${f.bold ? '700' : '400'} ${f.font_size * scale}px ${boothFontCss(f.font_family)}`
      ctx.fillStyle = f.color
      ctx.textBaseline = 'middle'
      ctx.textAlign = f.align === 'center' ? 'center' : f.align === 'right' ? 'right' : 'left'
      const tx = f.align === 'center' ? (f.x + f.w / 2) * scale : f.align === 'right' ? (f.x + f.w) * scale : f.x * scale
      ctx.fillText(boothText(f.placeholder, eventData), tx, (f.y + f.h / 2) * scale)
    }
    return canvas
  }

  async function encodePng(content: Record<string, SlotContent>): Promise<Blob> {
    const canvas = await renderFrameCanvas(content, null)
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
    )
  }

  /**
   * GIF with the full fwd+rev sequence baked in — boomerangs everywhere, each
   * frame composited inside the template. Frames are downscaled to GIF_WIDTH_MAX
   * (keeps encode time + file size sane) and the loop yields to the browser
   * between frames so the progress message actually paints.
   */
  async function encodeBoomerangGif(content: Record<string, SlotContent>): Promise<Blob> {
    const { GIFEncoder, quantize, applyPalette } = await import('gifenc')
    const seqLen = buildBoomerangSequence(new Array(BOOMERANG_FRAMES)).length
    const delay = frameDelayMs(BOOMERANG_FRAMES)
    const scale = Math.min(1, GIF_WIDTH_MAX / Math.max(1, tpl.width_px))
    const gif = GIFEncoder()
    for (let t = 0; t < seqLen; t++) {
      setSessionMsg(`Rendering boomerang frame ${t + 1}/${seqLen}…`)
      await new Promise((r) => setTimeout(r, 0)) // yield so React can paint the progress
      const canvas = await renderFrameCanvas(content, t, scale)
      const ctx = canvas.getContext('2d')!
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
      const palette = quantize(data, 256)
      const index = applyPalette(data, palette)
      gif.writeFrame(index, canvas.width, canvas.height, { palette, delay })
    }
    gif.finish()
    // copy into a fresh ArrayBuffer-backed Uint8Array (BlobPart-compatible)
    return new Blob([new Uint8Array(gif.bytes())], { type: 'image/gif' })
  }

  async function saveSet(content: Record<string, SlotContent>) {
    if (!eventId) return
    setSavingSet(true)
    setSessionMsg('Rendering your output…')
    try {
      const hasBoomerang = photoSlots.some((f) => content[f.id]?.kind === 'boomerang')
      const blob = hasBoomerang ? await encodeBoomerangGif(content) : await encodePng(content)
      setSessionMsg('Uploading…')
      const ext = hasBoomerang ? 'gif' : 'png'
      const path = `sets/${eventId}/${crypto.randomUUID()}.${ext}`
      const supabase = createClient()

      // Preferred: the booth bucket (migration 0004). Fallback: the
      // 'templates' bucket from migration 0001 whose public-read/admin-write
      // policies already cover a 'booth-sets/' prefix.
      let bucket = 'booth'
      let finalPath = path
      let uploadErr = (await supabase.storage.from('booth').upload(path, blob, { contentType: hasBoomerang ? 'image/gif' : 'image/png' })).error
      if (uploadErr) {
        bucket = 'templates'
        finalPath = `booth-sets/${path}`
        uploadErr = (await supabase.storage.from('templates').upload(finalPath, blob, { contentType: hasBoomerang ? 'image/gif' : 'image/png' })).error
      }
      if (uploadErr) throw uploadErr
      const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(finalPath)

      // Record the set: DB row when the table exists (best-effort), always
      // on this device so the gallery survives reloads.
      let row: ShotRow = {
        id: crypto.randomUUID(),
        kind: hasBoomerang ? 'boomerang' : 'photo',
        frames: hasBoomerang ? buildBoomerangSequence(new Array(BOOMERANG_FRAMES)).length : 1,
        public_url: urlData.publicUrl,
        created_at: new Date().toISOString(),
      }
      if (dbBooth) {
        const { data: dbRow, error: dbErr } = await supabase
          .from('booth_shots')
          .insert({
            event_id: eventId,
            kind: hasBoomerang ? 'boomerang' : 'photo',
            frames: row.frames,
            storage_path: finalPath,
            public_url: urlData.publicUrl,
            width_px: tpl.width_px,
            height_px: tpl.height_px,
          })
          .select('id, kind, frames, public_url, created_at')
          .single()
        if (!dbErr && dbRow) row = dbRow as unknown as ShotRow
      }
      addLocalShot(eventId, row)
      setShots((s) => [row, ...s])
      setSessionMsg('Set saved! Tap “New set” for the next one.')
    } catch (e) {
      setSessionMsg(`Could not save this set: ${(e as Error).message}`)
    } finally {
      setSavingSet(false)
    }
  }

  async function startSession() {
    if (!photoSlots.length) return setMessage('Add at least one photo placeholder first.')
    let id: string | null = tpl.id ?? null
    if (!id) {
      id = await save()
      if (!id) return
    }
    setMessage(null)
    setPhase('session')
  }

  function endSession() {
    setPhase('setup')
    setFlying(null)
    newSet()
  }

  const fontOptions = FONT_OPTIONS

  // ---- render --------------------------------------------------------------
  return (
    <>
      {phase === 'setup' ? (
        <>
          <PageHeader
            title="Photo booth"
            description="Design the booth template — background, photo slots and text — then start a session and capture photos and boomerangs straight into it."
            actions={
              <>
                <Button variant="secondary" onClick={async () => { const id = await save(); if (id) setMessage('Template saved.') }} disabled={saving || !eventId}>
                  <Save className="h-4 w-4" aria-hidden /> {saving ? 'Saving…' : 'Save template'}
                </Button>
                <Button onClick={startSession} disabled={!eventId || !photoSlots.length}>
                  <Play className="h-4 w-4" aria-hidden /> Start session
                </Button>
              </>
            }
          />

          {message ? <p role="status" className="glass mb-4 p-3 text-sm">{message}</p> : null}

          <div className="glass mb-4 space-y-3 p-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Saved booth templates" htmlFor="tpl-list">
                <Select
                  id="tpl-list"
                  value={tpl.id ?? ''}
                  onChange={(e) => {
                    const t = savedTemplates.find((x) => x.id === e.target.value)
                    if (t) { setTpl({ ...t }); setSlotContent({}); slotContentRef.current = {} }
                    else setTpl({ kind: 'booth', name: 'Booth template', event_id: null, background_url: null, width_px: 1000, height_px: 1400, fields: DEFAULT_FIELDS })
                    setSelected(null)
                  }}
                >
                  <option value="">— New template —</option>
                  {savedTemplates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </Select>
              </Field>
              <Field label="Template name" htmlFor="t-name">
                <Input id="t-name" value={tpl.name} onChange={(e) => setTpl({ ...tpl, name: e.target.value })} />
              </Field>
            </div>
            <p className="text-xs text-[var(--muted-foreground)]">
              Photo slots fill left-to-right as you capture. Text supports literal captions or tokens like{' '}
              <code>{'{{event_name}}'}</code>, <code>{'{{event_date}}'}</code>, <code>{'{{event_venue}}'}</code>.
            </p>
            {dbBooth === false ? (
              <p role="status" className="rounded-lg border border-[rgb(var(--border))] bg-[rgb(var(--muted))] p-2 text-xs">
                Booth database storage is not set up yet, so templates and the saved gallery live on this device.
                Outputs still upload and share normally. To store booth data server-side, run{' '}
                <code>supabase/migrations/0004_booth.sql</code> in the Supabase SQL editor (safe to re-run).
              </p>
            ) : null}
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_300px]">
            <div className="glass p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <input
                  type="file"
                  accept="image/png,image/jpeg"
                  id="booth-bg-upload"
                  className="sr-only"
                  onChange={(e) => e.target.files?.[0] && uploadBackground(e.target.files[0])}
                />
                <Button variant="secondary" size="sm" onClick={() => document.getElementById('booth-bg-upload')?.click()}>
                  <ImagePlus className="h-4 w-4" aria-hidden /> Upload background
                </Button>
                <Button variant="secondary" size="sm" onClick={() => addField('photo')}>
                  <Plus className="h-4 w-4" aria-hidden /> Add photo slot
                </Button>
                <Button variant="secondary" size="sm" onClick={() => addField('text')}>
                  <Type className="h-4 w-4" aria-hidden /> Add text
                </Button>
              </div>
              <div
                className="relative mx-auto w-full overflow-hidden rounded-xl border border-[rgb(var(--border))] bg-white"
                style={{ aspectRatio: `${tpl.width_px} / ${tpl.height_px}` }}
              >
                {tpl.background_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={tpl.background_url} alt="Booth background" className="absolute inset-0 h-full w-full object-fill" />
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
                    aria-label={`Field ${f.placeholder} — drag to reposition, corner handle to resize`}
                    className="absolute cursor-move touch-none"
                    style={{
                      left: `${(f.x / tpl.width_px) * 100}%`,
                      top: `${(f.y / tpl.height_px) * 100}%`,
                      width: `${(f.w / tpl.width_px) * 100}%`,
                      height: `${(f.h / tpl.height_px) * 100}%`,
                    }}
                  >
                    {f.type === 'photo' ? (
                      <span className={`flex h-full w-full items-center justify-center border-2 border-dashed border-[var(--primary)]/60 bg-white/40 text-xs font-medium text-[var(--primary)] ${selected === f.id ? 'outline outline-2 outline-[var(--primary)]' : ''}`}>
                        Photo slot
                      </span>
                    ) : (
                      <span
                        className={`flex h-full w-full items-center justify-center truncate leading-none ${selected === f.id ? 'outline outline-2 outline-[var(--primary)]' : ''}`}
                        style={{
                          fontSize: `${(f.font_size / tpl.width_px) * 100}cqw`,
                          color: f.color,
                          fontWeight: f.bold ? 700 : 400,
                          fontStyle: f.italic ? 'italic' : 'normal',
                          fontFamily: boothFontCss(f.font_family),
                          containerType: 'inline-size',
                        }}
                      >
                        {f.placeholder}
                      </span>
                    )}
                    {selected === f.id ? (
                      <span data-resize="1" role="presentation" title="Drag to resize" className="absolute -bottom-1 -right-1 h-3.5 w-3.5 cursor-nwse-resize rounded-sm border-2 border-white bg-[var(--primary)]" />
                    ) : null}
                  </button>
                ))}
              </div>
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                Preview at {tpl.width_px}×{tpl.height_px}px. Drag fields to move, corner handle to resize.
              </p>
            </div>

            <div className="glass space-y-4 p-4">
              <h2 className="font-semibold">Field properties</h2>
              {sel ? (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="X" htmlFor="b-x"><Input id="b-x" type="number" value={sel.x} onChange={(e) => updateField(sel.id, { x: +e.target.value })} /></Field>
                    <Field label="Y" htmlFor="b-y"><Input id="b-y" type="number" value={sel.y} onChange={(e) => updateField(sel.id, { y: +e.target.value })} /></Field>
                    <Field label="Width" htmlFor="b-w"><Input id="b-w" type="number" value={sel.w} onChange={(e) => updateField(sel.id, { w: +e.target.value })} /></Field>
                    <Field label="Height" htmlFor="b-h"><Input id="b-h" type="number" value={sel.h} onChange={(e) => updateField(sel.id, { h: +e.target.value })} /></Field>
                  </div>
                  {sel.type === 'text' ? (
                    <>
                      <Field label="Text or {'{{placeholder}}'}" htmlFor="b-text" hint="Type a caption or a token like {{event_name}}">
                        <Input id="b-text" value={sel.placeholder} onChange={(e) => updateField(sel.id, { placeholder: e.target.value })} />
                      </Field>
                      <div className="grid grid-cols-2 gap-3">
                        <Field label="Font" htmlFor="b-ff">
                          <Select id="b-ff" value={sel.font_family ?? 'helvetica'} onChange={(e) => updateField(sel.id, { font_family: e.target.value as 'helvetica' | 'times' | 'courier' })}>
                            {fontOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </Select>
                        </Field>
                        <Field label="Size (px)" htmlFor="b-fs"><Input id="b-fs" type="number" value={sel.font_size} onChange={(e) => updateField(sel.id, { font_size: +e.target.value })} /></Field>
                      </div>
                      <Field label="Color" htmlFor="b-color"><Input id="b-color" type="color" value={sel.color} onChange={(e) => updateField(sel.id, { color: e.target.value })} /></Field>
                      <Field label="Align" htmlFor="b-align">
                        <Select id="b-align" value={sel.align} onChange={(e) => updateField(sel.id, { align: e.target.value as 'left' | 'center' | 'right' })}>
                          <option value="left">Left</option><option value="center">Center</option><option value="right">Right</option>
                        </Select>
                      </Field>
                      <div className="flex gap-4">
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={sel.bold ?? false} onChange={(e) => updateField(sel.id, { bold: e.target.checked })} /> Bold
                        </label>
                        <label className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={sel.italic ?? false} onChange={(e) => updateField(sel.id, { italic: e.target.checked })} /> Italic
                        </label>
                      </div>
                    </>
                  ) : null}
                  <Button variant="danger" size="sm" onClick={() => { setTpl((t) => ({ ...t, fields: t.fields.filter((f) => f.id !== sel.id) })); setSelected(null) }}>
                    <Trash2 className="h-4 w-4" aria-hidden /> Remove field
                  </Button>
                </>
              ) : (
                <p className="text-sm text-[var(--muted-foreground)]">Select a field on the preview to edit it.</p>
              )}
            </div>
          </div>
        </>
      ) : (
        <>
          <PageHeader
            title="Booth session"
            description="Left: the live template output — captures fly into their slots. Right: your camera feed."
            actions={
              <>
                <Button variant="secondary" onClick={newSet} disabled={savingSet}>
                  <RotateCcw className="h-4 w-4" aria-hidden /> New set
                </Button>
                <Button variant="secondary" onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))} disabled={!camOn}>
                  <SwitchCamera className="h-4 w-4" aria-hidden /> Switch camera
                </Button>
                <Button variant="danger" onClick={endSession}>
                  <CameraOff className="h-4 w-4" aria-hidden /> End session
                </Button>
              </>
            }
          />

          {sessionMsg ? <p role="status" className="glass mb-4 p-3 text-sm">{sessionMsg}</p> : null}

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            {/* LEFT — live template output */}
            <div className="glass p-4">
              <div className="mb-3 flex items-center justify-between text-sm">
                <h2 className="font-semibold">Output preview</h2>
                <span className="text-[var(--muted-foreground)]">{filledCount}/{photoSlots.length} slots</span>
              </div>
              <div
                className="relative mx-auto w-full overflow-hidden rounded-xl border border-[rgb(var(--border))] bg-white"
                style={{ aspectRatio: `${tpl.width_px} / ${tpl.height_px}` }}
              >
                {tpl.background_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={tpl.background_url} alt="" className="absolute inset-0 h-full w-full object-fill" />
                ) : (
                  <div className="absolute inset-0 bg-white" />
                )}
                {tpl.fields.map((f) => {
                  if (f.type === 'photo') {
                    const c = slotContent[f.id]
                    return (
                      <div
                        key={f.id}
                        ref={(el) => { if (el) slotRefs.current.set(f.id, el); else slotRefs.current.delete(f.id) }}
                        className={`absolute overflow-hidden ${c ? '' : 'border-2 border-dashed border-slate-300 bg-slate-50'} ${justFilled === f.id ? 'booth-pop' : ''}`}
                        style={{
                          left: `${(f.x / tpl.width_px) * 100}%`,
                          top: `${(f.y / tpl.height_px) * 100}%`,
                          width: `${(f.w / tpl.width_px) * 100}%`,
                          height: `${(f.h / tpl.height_px) * 100}%`,
                        }}
                      >
                        {c ? (
                          c.kind === 'boomerang' ? <BoomerangImg frames={c.frames} /> : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={c.src} alt="" className="h-full w-full object-cover" />
                          )
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-xs text-slate-400">Waiting…</span>
                        )}
                      </div>
                    )
                  }
                  if (f.type === 'text') {
                    return (
                      <span
                        key={f.id}
                        className="absolute flex items-center justify-center truncate leading-none"
                        style={{
                          left: `${(f.x / tpl.width_px) * 100}%`,
                          top: `${(f.y / tpl.height_px) * 100}%`,
                          width: `${(f.w / tpl.width_px) * 100}%`,
                          height: `${(f.h / tpl.height_px) * 100}%`,
                          fontSize: `${(f.font_size / tpl.width_px) * 100}cqw`,
                          color: f.color,
                          fontWeight: f.bold ? 700 : 400,
                          fontStyle: f.italic ? 'italic' : 'normal',
                          fontFamily: boothFontCss(f.font_family),
                          textAlign: f.align,
                          containerType: 'inline-size',
                        }}
                      >
                        {boothText(f.placeholder, eventData)}
                      </span>
                    )
                  }
                  return null
                })}
              </div>
              {savingSet ? <p className="mt-2 text-xs text-[var(--muted-foreground)]">Rendering & saving your output…</p> : null}
            </div>

            {/* RIGHT — live camera feed (2/3) */}
            <div className="glass p-4 lg:order-last">
              <div
                ref={cameraBoxRef}
                className="relative mx-auto aspect-video w-full overflow-hidden rounded-xl border border-[rgb(var(--border))] bg-black"
              >
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className="h-full w-full object-cover"
                  style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
                />
                {!camOn ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-sm text-white/80">
                    <Camera className="h-8 w-8" aria-hidden />
                    {camError ?? 'Starting camera…'}
                  </div>
                ) : null}
                {capturing ? (
                  <span className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-xs font-medium text-white">
                    <span className="booth-rec h-2.5 w-2.5 rounded-full bg-red-500" aria-hidden /> Boomerang…
                  </span>
                ) : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button onClick={takePhoto} disabled={!camOn || capturing || savingSet}>
                  <Camera className="h-4 w-4" aria-hidden /> Take photo
                </Button>
                <Button onClick={captureBoomerang} disabled={!camOn || capturing || savingSet}>
                  <Play className="h-4 w-4" aria-hidden /> {capturing ? 'Capturing…' : 'Boomerang'}
                </Button>
                <Button variant="secondary" onClick={() => setMirror((m) => !m)}>Mirror</Button>
              </div>
              <p className="mt-2 text-xs text-[var(--muted-foreground)]">
                Each capture flies into the next open slot. When every slot is full the output saves automatically
                (PNG, or a GIF that plays forward-and-back when a boomerang is in the set).
              </p>
            </div>
          </div>

          {/* saved shots gallery */}
          {shots.length ? (
            <div className="glass mt-4 p-4">
              <h2 className="mb-3 font-semibold">Saved outputs</h2>
              <div className="flex gap-3 overflow-x-auto pb-1">
                {shots.map((s) => (
                  <a
                    key={s.id}
                    href={s.public_url}
                    download
                    target="_blank"
                    rel="noreferrer"
                    className="group relative block h-24 w-24 shrink-0 overflow-hidden rounded-lg border border-[rgb(var(--border))]"
                    title={`Saved ${s.kind}${s.frames > 1 ? ` (${s.frames} frames)` : ''}`}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={s.public_url} alt={s.kind} className="h-full w-full object-cover" />
                    <span className="absolute inset-x-0 bottom-0 flex items-center justify-center bg-black/55 py-0.5 text-[10px] text-white opacity-0 transition group-hover:opacity-100">
                      <Download className="mr-1 h-3 w-3" aria-hidden /> Download
                    </span>
                  </a>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}

      {/* falling frame overlay (drops from the camera into the template slot) */}
      {flying ? (
        <div className="pointer-events-none fixed inset-0 z-50" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={flying.src}
            alt=""
            className="absolute rounded-lg shadow-2xl"
            style={{
              left: flying.from.x,
              top: flying.from.y,
              width: flying.from.w,
              height: flying.from.h,
              transformOrigin: 'top left',
              transform: flying.started
                ? `translate(${flying.to.x - flying.from.x}px, ${flying.to.y - flying.from.y}px) rotate(0deg) scale(${flying.to.w / flying.from.w}, ${flying.to.h / flying.from.h})`
                : 'rotate(7deg)',
              transition: 'transform .72s cubic-bezier(.35,.85,.35,1.05)',
            }}
          />
        </div>
      ) : null}
    </>
  )
}
