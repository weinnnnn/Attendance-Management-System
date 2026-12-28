'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/primitives'
import { Input, Textarea } from '@/components/ui/form'
import { eventSchema } from '@/lib/schemas'

function localInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function NewEventButton() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<string | null>(null)
  const [form, setForm] = useState(() => ({
    name: '',
    slug: '',
    code: '',
    description: '',
    start_at: localInput(new Date(Date.now() + 7 * 86400e3)),
    end_at: localInput(new Date(Date.now() + 7 * 86400e3 + 8 * 3600e3)),
    venue: '',
    organizer: '',
  }))

  async function save() {
    setErrors(null)
    const parsed = eventSchema.safeParse({
      ...form,
      status: 'upcoming',
      min_attendance_pct: 80,
      min_attendance_minutes: 0,
      required_sessions: 0,
      grace_minutes: 0,
      scan_cooldown_seconds: 20,
      start_at: new Date(form.start_at).toISOString(),
      end_at: new Date(form.end_at).toISOString(),
    })
    if (!parsed.success) return setErrors(parsed.error.issues.map((i) => i.message).join('; '))
    setSaving(true)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const { error, data } = await supabase
      .from('events')
      .insert({ ...parsed.data, created_by: user?.id })
      .select('id')
      .single()
    setSaving(false)
    if (error) return setErrors(error.message)
    setOpen(false)
    router.push(`/events/${data.id}`)
    router.refresh()
  }

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [k]: e.target.value })

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="h-4 w-4" aria-hidden /> New event
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Create event" wide>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Event name" htmlFor="ev-name">
            <Input id="ev-name" value={form.name} onChange={set('name')} required />
          </Field>
          <Field label="Event code" htmlFor="ev-code" hint="Used in registration/ticket numbers, e.g. ITSO2026">
            <Input id="ev-code" value={form.code} onChange={set('code')} required />
          </Field>
          <Field label="URL slug" htmlFor="ev-slug" hint="Scanning URL: /registration/<slug>">
            <Input id="ev-slug" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} required />
          </Field>
          <Field label="Venue" htmlFor="ev-venue">
            <Input id="ev-venue" value={form.venue} onChange={set('venue')} required />
          </Field>
          <Field label="Starts" htmlFor="ev-start">
            <Input id="ev-start" type="datetime-local" value={form.start_at} onChange={set('start_at')} required />
          </Field>
          <Field label="Ends" htmlFor="ev-end">
            <Input id="ev-end" type="datetime-local" value={form.end_at} onChange={set('end_at')} required />
          </Field>
          <div className="sm:col-span-2">
            <Field label="Organizer" htmlFor="ev-org">
              <Input id="ev-org" value={form.organizer} onChange={set('organizer')} />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Description" htmlFor="ev-desc">
              <Textarea id="ev-desc" rows={3} value={form.description} onChange={set('description')} />
            </Field>
          </div>
        </div>
        {errors ? (
          <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
            {errors}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            {saving ? 'Creating…' : 'Create event'}
          </Button>
        </div>
      </Dialog>
    </>
  )
}
