'use client'

import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/ui/primitives'

type ExportKind = 'participants' | 'attendance' | 'evaluations' | 'volunteers'
const KINDS: { value: ExportKind; label: string; description: string }[] = [
  { value: 'participants', label: 'Participants', description: 'Registration directory with statuses and attendance totals' },
  { value: 'attendance', label: 'Attendance sessions', description: 'Per-participant time-in/time-out intervals and durations' },
  { value: 'evaluations', label: 'Qualification results', description: 'Attendance percentage and qualification status' },
  { value: 'volunteers', label: 'Volunteer activity', description: 'Scan counts per volunteer (counts need operational context — not a performance score)' },
]

export default function ReportsPage({ params }: { params: Promise<{ id: string }> }) {
  const [eventId, setEventId] = useState<string | null>(null)
  const [eventSlug, setEventSlug] = useState('')

  useEffect(() => {
    params.then(async (p) => {
      setEventId(p.id)
      const supabase = createClient()
      const { data: event } = await supabase.from('events').select('slug').eq('id', p.id).single()
      setEventSlug(event?.slug ?? '')
    })
  }, [params])

  return (
    <>
      <PageHeader
        title="Reports & exports"
        description="Exports respect your access permissions (RLS) and sanitize cells against spreadsheet formula injection."
      />
      <div className="grid gap-4 md:grid-cols-2">
        {KINDS.map((k) => (
          <div key={k.value} className="glass p-5">
            <h2 className="font-semibold">{k.label}</h2>
            <p className="mt-1 text-sm text-[var(--muted-foreground)]">{k.description}</p>
            <div className="mt-3 flex gap-2">
              <a
                href={`/api/exports/${k.value}?event_id=${eventId}&format=csv`}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-4 text-sm font-medium"
              >
                <Download className="h-4 w-4" aria-hidden /> CSV
              </a>
              <a
                href={`/api/exports/${k.value}?event_id=${eventId}&format=xlsx`}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-4 text-sm font-medium"
              >
                <Download className="h-4 w-4" aria-hidden /> Excel
              </a>
            </div>
          </div>
        ))}
      </div>
      <p className="mt-6 text-xs text-[var(--muted-foreground)]">
        Scanner URL for this event: <code>/registration/{eventSlug}</code> — share with volunteers only.
      </p>
    </>
  )
}
