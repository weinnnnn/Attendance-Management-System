'use client'

import { useEffect, useMemo, useState } from 'react'
import { Printer } from 'lucide-react'

export function TicketView({
  ticketNumber,
  registrationNumber,
  participantName,
  organization,
  eventName,
  eventDate,
  venue,
  timezone,
  qrToken,
}: {
  ticketNumber: string
  registrationNumber: string
  participantName: string
  organization: string | null
  eventName: string
  eventDate: string | null
  venue: string
  timezone: string
  qrToken: string | null
}) {
  const [qr, setQr] = useState<string | null>(null)
  const dateStr = useMemo(
    () =>
      eventDate
        ? new Intl.DateTimeFormat('en-PH', {
            timeZone: timezone,
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
          }).format(new Date(eventDate))
        : '',
    [eventDate, timezone]
  )

  useEffect(() => {
    if (qrToken) {
      import('qrcode').then((QR) => QR.default.toDataURL(qrToken, { width: 420, margin: 1 }).then(setQr))
    }
  }, [qrToken])

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="print-sheet glass w-full max-w-md overflow-hidden p-0">
        <div className="bg-gradient-to-r from-[#0a84ff] to-[#5856d6] p-5 text-white">
          <p className="text-xs uppercase tracking-widest opacity-80">Admission ticket</p>
          <h1 className="mt-1 text-xl font-semibold">{eventName}</h1>
          <p className="mt-1 text-sm opacity-90">{dateStr}{venue ? ` · ${venue}` : ''}</p>
        </div>
        <div className="space-y-4 p-6">
          <div>
            <p className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Participant</p>
            <p className="text-lg font-semibold">{participantName}</p>
            {organization ? <p className="text-sm text-[var(--muted-foreground)]">{organization}</p> : null}
          </div>
          <div className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <p className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Ticket no.</p>
              <p className="font-mono">{ticketNumber}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-[var(--muted-foreground)]">Registration no.</p>
              <p className="font-mono">{registrationNumber}</p>
            </div>
          </div>
          <div className="flex flex-col items-center gap-2 rounded-xl border border-[rgb(var(--border))] p-4">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={qr} alt={`QR code for ticket ${ticketNumber}`} className="h-56 w-56" />
            ) : (
              <div className="flex h-56 w-56 items-center justify-center rounded-lg bg-[rgb(var(--surface))] text-sm text-[var(--muted-foreground)]">
                QR unavailable
              </div>
            )}
            <p className="text-xs text-[var(--muted-foreground)]">
              Present this QR code at the venue. Scanning alternates between time-in and time-out.
            </p>
          </div>
        </div>
        <div className="no-print flex justify-end border-t border-[rgb(var(--border))] p-4">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-[var(--primary)] px-4 text-sm font-medium text-white"
          >
            <Printer className="h-4 w-4" aria-hidden /> Save as PDF / Print
          </button>
        </div>
      </div>
    </main>
  )
}
