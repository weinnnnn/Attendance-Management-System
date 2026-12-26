'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'

export function AddParticipantButton({ eventId }: { eventId: string }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', organization: '', course_position: '' })

  async function save() {
    setError(null)
    if (!form.full_name.trim()) return setError('Full name is required')
    setSaving(true)
    const supabase = createClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    const { data: event } = await supabase.from('events').select('code').eq('id', eventId).single()
    if (!event) {
      setSaving(false)
      return setError('Event not found')
    }
    // find or create the global participant profile (no silent overwrite)
    let participantId: string | null = null
    if (form.email) {
      const { data: existing } = await supabase
        .from('participants')
        .select('id')
        .ilike('email', form.email)
        .is('deleted_at', null)
        .maybeSingle()
      participantId = existing?.id ?? null
    }
    if (!participantId) {
      const { data: created, error: pErr } = await supabase
        .from('participants')
        .insert({ ...form, created_by: user?.id })
        .select('id')
        .single()
      if (pErr) {
        setSaving(false)
        return setError(pErr.message)
      }
      participantId = created.id
    }
    // registration for this event (number generated atomically by RPC)
    const { data: regId, error: rErr } = await supabase.rpc('create_registration', {
      p_event: eventId,
      p_participant: participantId,
    })

    if (rErr) {
      setSaving(false)
      return setError(
        rErr.message.includes('duplicate') ? 'This participant is already registered for the event.' : rErr.message
      )
    }
    setSaving(false)
    setOpen(false)
    router.refresh()
  }

  return (
    <>
      <Button variant="secondary" onClick={() => setOpen(true)}>
        <UserPlus className="h-4 w-4" aria-hidden /> Add manually
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Add participant">
        <div className="space-y-4">
          <Field label="Full name" htmlFor="ap-name">
            <Input id="ap-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />
          </Field>
          <Field label="Email" htmlFor="ap-email">
            <Input id="ap-email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <Field label="Phone" htmlFor="ap-phone">
            <Input id="ap-phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label="Organization" htmlFor="ap-org">
            <Input id="ap-org" value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} />
          </Field>
          <Field label="Course / position" htmlFor="ap-course">
            <Input id="ap-course" value={form.course_position} onChange={(e) => setForm({ ...form, course_position: e.target.value })} />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button onClick={save} disabled={saving}>
              {saving ? 'Saving…' : 'Add participant'}
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  )
}
