'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { UserPlus, Wand2, Mail, TicketCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Field } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'
import { useToast } from '@/components/ui/toast'

export function AddParticipantButton({ eventId }: { eventId: string }) {
  const router = useRouter()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<{ hasEmail: boolean } | null>(null)
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', organization: '', course_position: '' })

  function openDialog() {
    setAdded(null)
    setError(null)
    setForm({ full_name: '', email: '', phone: '', organization: '', course_position: '' })
    setOpen(true)
  }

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
    const { error: rErr } = await supabase.rpc('create_registration', {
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
    setAdded({ hasEmail: Boolean(form.email.trim()) })
    toast.success('Participant added', `${form.full_name.trim()} is now registered for this event.`)
    router.refresh()
  }

  return (
    <>
      <Button variant="secondary" onClick={openDialog}>
        <UserPlus className="h-4 w-4" aria-hidden /> Add manually
      </Button>
      <Dialog open={open} onClose={() => setOpen(false)} title="Add participant">
        {added ? (
          <div className="space-y-4">
            <p className="flex items-center gap-2 text-sm font-medium text-[var(--success)]">
              <TicketCheck className="h-5 w-5" aria-hidden /> Participant registered.
            </p>
            <div className="rounded-xl border border-[rgb(var(--border))] p-3 text-sm">
              <p className="font-semibold">To send them their QR ticket:</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-[var(--muted-foreground)]">
                <li>Open <strong>Tickets</strong> in the sidebar → click “Generate all tickets”.</li>
                <li>Open <strong>Email tickets</strong> → click “Send to participants”.{!added.hasEmail ? ' (This participant has no email — their QR can be scanned from Tickets, or share the ticket link.)' : ''}</li>
              </ol>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => { setOpen(false); openDialog() }}>
                Add another
              </Button>
              <Button variant="secondary" onClick={() => { setOpen(false); router.push(`/events/${eventId}/tickets`) }}>
                <Wand2 className="h-4 w-4" aria-hidden /> Generate tickets
              </Button>
              {added.hasEmail ? (
                <Button onClick={() => { setOpen(false); router.push(`/events/${eventId}/email`) }}>
                  <Mail className="h-4 w-4" aria-hidden /> Email tickets
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Full name" htmlFor="ap-name">
              <Input id="ap-name" value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} required />
            </Field>
            <Field label="Email" htmlFor="ap-email" hint="Needed if you want to email them their QR ticket">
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
        )}
      </Dialog>
    </>
  )
}
