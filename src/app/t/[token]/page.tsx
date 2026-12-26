import { notFound } from 'next/navigation'
import { createServiceClient } from '@/lib/supabase/admin'
import { TicketView } from '@/components/ticket-view'

export const dynamic = 'force-dynamic'

/**
 * Secure ticket download link: /t/<download_token>
 * The UUID token is an unguessable bearer capability; nothing else about the
 * participant is exposed in the URL. RLS does not apply here (public viewer),
 * so lookup is by the capability token only, via the service client.
 */
export default async function TicketPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const supabase = createServiceClient()

  const { data: ticket } = await supabase
    .from('tickets')
    .select('id, ticket_number, status, download_token, registration_id')
    .eq('download_token', token)
    .single()
  if (!ticket || ticket.status === 'revoked') notFound()

  const { data: reg } = await supabase
    .from('event_registrations')
    .select('id, registration_number, custom_data, participants(full_name, email, organization)')
    .eq('id', ticket.registration_id)
    .single()
  if (!reg) notFound()

  const { data: tokenRow } = await supabase
    .from('qr_tokens')
    .select('token')
    .eq('registration_id', reg.id)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()

  const { data: event } = await supabase
    .from('events')
    .select('name, start_at, venue, timezone')
    .eq('id', (await supabase.from('event_registrations').select('event_id').eq('id', reg.id).single()).data!.event_id)
    .single()

  const p = reg.participants as unknown as { full_name: string; email: string; organization: string | null }

  return (
    <TicketView
      ticketNumber={ticket.ticket_number}
      registrationNumber={reg.registration_number}
      participantName={p.full_name}
      organization={p.organization}
      eventName={event?.name ?? ''}
      eventDate={event?.start_at ?? null}
      venue={event?.venue ?? ''}
      timezone={event?.timezone ?? 'Asia/Manila'}
      qrToken={tokenRow?.token ?? null}
    />
  )
}
