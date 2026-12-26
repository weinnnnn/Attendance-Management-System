import { notFound } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'

/** Secure document link: /d/<download_token> — bearer capability, like tickets. */
export default async function DocumentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const supabase = createServiceClient()

  const { data: doc } = await supabase
    .from('issued_documents')
    .select('document_number, status, registration_id')
    .eq('download_token', token)
    .single()
  if (!doc) notFound()

  const { data: reg } = await supabase
    .from('event_registrations')
    .select('id, registration_number, participants(full_name, organization), events(name, start_at, venue, timezone), attendance_evaluations(attendance_pct, attendance_minutes, status)')
    .eq('id', doc.registration_id)
    .single()
  if (!reg) notFound()

  const p = reg.participants as unknown as { full_name: string; organization: string | null }
  const ev = reg.events as unknown as { name: string; start_at: string; venue: string | null; timezone: string } | null
  const evalRow = (reg.attendance_evaluations as unknown as { attendance_pct: number; attendance_minutes: number; status: string }[] | null)?.[0]

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="print-sheet glass w-full max-w-md overflow-hidden p-0">
        <div className="bg-gradient-to-r from-[#30d158] to-[#0a84ff] p-5 text-white">
          <p className="text-xs uppercase tracking-widest opacity-80">Post-event document</p>
          <h1 className="mt-1 text-xl font-semibold">{ev?.name ?? ''}</h1>
          <p className="mt-1 text-sm opacity-90">
            Issued to {p.full_name}
          </p>
        </div>
        <div className="space-y-4 p-6 text-sm">
          <dl className="grid grid-cols-2 gap-3">
            <div>
              <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Document no.</dt>
              <dd className="font-mono">{doc.document_number}</dd>
            </div>
            <div>
              <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Registration no.</dt>
              <dd className="font-mono">{reg.registration_number}</dd>
            </div>
            {evalRow ? (
              <>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Attendance</dt>
                  <dd>{evalRow.attendance_minutes} min ({evalRow.attendance_pct}%)</dd>
                </div>
                <div>
                  <dt className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Result</dt>
                  <dd className="capitalize">{evalRow.status.replace(/_/g, ' ')}</dd>
                </div>
              </>
            ) : null}
          </dl>
          <p className="text-xs text-[var(--muted-foreground)]">
            Verify this document with code <code className="font-mono">{doc.document_number}</code> against the issuing organization.
          </p>
        </div>
        <div className="no-print flex justify-end border-t border-[rgb(var(--border))] p-4">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--primary)] px-4 text-sm font-medium text-white"
          >
            Save as PDF / Print
          </button>
        </div>
      </div>
    </main>
  )
}
