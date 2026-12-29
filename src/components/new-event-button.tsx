'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/primitives'
import { Input, Textarea } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'
import { eventSchema } from '@/lib/schemas'

function localInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** URL-safe slug derived from an event name. */
function slugify(name: string) {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/[\s-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
}

export function NewEventButton() {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [errors, setErrors] = useState<string | null>(null)
  const [slugEdited, setSlugEdited] = useState(false)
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

  // while the user has not typed a slug themselves, keep auto-deriving it
  // from the event name — one less thing to get wrong, and no more
  // "duplicate key value violates unique constraint events_slug_key" on
  // events that share a name
  function setName(name: string) {
    setForm((f) => ({ ...f, name, slug: slugEdited ? f.slug : slugify(name) }))
  }

  async function save() {
    setErrors(null)
    const parsed = eventSchema.safeParse({
      ...form,
      slug: slugify(form.slug || form.name),
      status: 'upcoming',
      min_attendance_pct: 80,
      min_attendance_minutes: 0,
      required_sessions: 0,
      grace_minutes: 0,
      scan_cooldown_seconds: 20,
      start_at: new Date(form.start_at).toISOString(),
      end_at: new Date(form.end_at).toISOString(),
    })
    if (parsed.success && parsed.data.slug.length < 3) {
      return setErrors('URL slug needs at least 3 characters (letters, numbers, dashes)')
    }
    if (!parsed.success) return setErrors(parsed.error.issues.map((i) => i.message).join('; '))
    setSaving(true)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()

    // retry on slug collisions: /registration/<slug> must be unique, so when the
    // chosen slug is taken we append a short suffix instead of failing
    let attempt = 0
    let data: { id: string } | null = null
    let lastError: string | null = null
    while (attempt < 5) {
      attempt += 1
      const slug =
        attempt === 1 ? parsed.data.slug : `${parsed.data.slug.slice(0, 50)}-${Math.random().toString(36).slice(2, 6)}`
      const { error, data: created } = await supabase
        .from('events')
        .insert({ ...parsed.data, slug, created_by: user?.id })
        .select('id')
        .single()
      if (!error) {
        data = created
        break
      }
      lastError = error.message
      // only a taken slug is retryable — anything else (validation, auth) aborts
      const slugTaken =
        (error.code === '23505' || /events_slug_key|duplicate key/i.test(error.message)) &&
        /slug/i.test(error.message)
      if (!slugTaken) break
    }
    setSaving(false)
    if (!data) {
      toast.error('Could not create the event', lastError ?? 'Please try again.')
      return setErrors(lastError ?? 'Could not create the event')
    }
    setOpen(false)
    setSlugEdited(false)
    toast.success('Event created', 'Continue with import, tickets and volunteers.')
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
            <Input id="ev-name" value={form.name} onChange={(e) => setName(e.target.value)} required />
          </Field>
          <Field label="Event code" htmlFor="ev-code" hint="Used in registration/ticket numbers, e.g. ITSO2026">
            <Input id="ev-code" value={form.code} onChange={set('code')} required />
          </Field>
          <Field
            label="URL slug"
            htmlFor="ev-slug"
            hint={slugEdited ? 'Scanning URL: /registration/<slug>' : 'Auto-filled from the event name — edit if you want a custom one'}
          >
            <Input
              id="ev-slug"
              value={form.slug}
              onChange={(e) => {
                setSlugEdited(true)
                setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })
              }}
              required
            />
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
