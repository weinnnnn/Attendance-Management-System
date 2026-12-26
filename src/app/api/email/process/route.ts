import { NextResponse, type NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/admin'
import { getSessionUser, isAdminRole } from '@/lib/rbac'
import { resolveProvider } from '@/lib/email/provider'
import { buildPlaceholderData, renderPlaceholders } from '@/lib/placeholders'
import { renderTicketPdf } from '@/lib/ticket-pdf'

export const maxDuration = 60

const BATCH = 25 // rate-limit friendly; cron runs every minute

/**
 * Email worker — invoked by Vercel Cron (every minute) or manually by an admin.
 * Runs with the service role because queued jobs must be processed outside any
 * single user's RLS scope; it only touches email_jobs/email_logs and reads
 * registration data for placeholder resolution.
 */
async function processJobs() {
  const supabase = createServiceClient()

  // claim one pending job
  const { data: jobs } = await supabase
    .from('email_jobs')
    .select('id, event_id, provider, from_name, from_address, reply_to, cc, bcc, subject, body_html, body_text, attachment_kind, status')
    .eq('status', 'pending')
    .order('created_at', { ascending: true })
    .limit(1)
  const job = jobs?.[0]
  if (!job) return NextResponse.json({ ok: true, message: 'No pending jobs' })

  await supabase.from('email_jobs').update({ status: 'processing', started_at: new Date().toISOString() }).eq('id', job.id)

  const { data: event } = await supabase.from('events').select('*').eq('id', job.event_id).single()

  // background image bytes for ticket attachments
  let backgroundBytes: Uint8Array | null = null
  let templateFields: { fields: unknown[]; width_px: number; height_px: number } | null = null
  if (job.attachment_kind === 'ticket_pdf' && event?.ticket_template_id) {
    const { data: tpl } = await supabase.from('templates').select('fields, width_px, height_px, background_url').eq('id', event.ticket_template_id).single()
    if (tpl) {
      templateFields = { fields: tpl.fields as unknown[], width_px: tpl.width_px, height_px: tpl.height_px }
      if (tpl.background_url) {
        const res = await fetch(tpl.background_url)
        if (res.ok) backgroundBytes = new Uint8Array(await res.arrayBuffer())
      }
    }
  }

  const { data: logs } = await supabase
    .from('email_logs')
    .select('id, registration_id, to_email, attempts')
    .eq('job_id', job.id)
    .in('status', ['pending', 'queued'])
    .lt('attempts', 3)
    .order('created_at')
    .limit(BATCH)

  let provider
  try {
    provider = resolveProvider(job.provider)
  } catch (e) {
    await supabase.from('email_jobs').update({ status: 'failed', finished_at: new Date().toISOString() }).eq('id', job.id)
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'provider config error' }, { status: 500 })
  }

  let sent = 0
  let failed = 0
  for (const log of logs ?? []) {
    const { data: reg } = await supabase
      .from('event_registrations')
      .select('id, registration_number, participants(full_name, email, phone, organization), tickets(ticket_number, status, download_token)')
      .eq('id', log.registration_id)
      .single()
    const ticket = (reg?.tickets as unknown as { ticket_number: string; status: string; download_token: string }[] | null)?.find((t) => t.status !== 'revoked')
    if (!reg) {
      await supabase.from('email_logs').update({ status: 'failed', error_message: 'Registration not found' }).eq('id', log.id)
      failed += 1
      continue
    }
    const p = reg.participants as unknown as { full_name: string; email: string; phone: string | null; organization: string | null }

    const data = buildPlaceholderData({
      fullName: p.full_name,
      email: p.email,
      phone: p.phone,
      organization: p.organization,
      eventName: event?.name ?? '',
      eventStartAt: event?.start_at ?? null,
      eventVenue: event?.venue,
      eventTimezone: event?.timezone,
      registrationNumber: reg.registration_number,
      ticketNumber: ticket?.ticket_number,
    })

    let html = renderPlaceholders(job.body_html, data).text
    const text = job.body_text ? renderPlaceholders(job.body_text, data).text : undefined

    const attachments: { filename: string; content: Buffer; content_type: string }[] = []
    if (job.attachment_kind === 'ticket_link' && ticket) {
      const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''
      html += `<p><a href="${baseUrl}/t/${ticket.download_token}">Download your ticket</a></p>`
    }

    if (job.attachment_kind === 'ticket_pdf' && ticket && templateFields) {
      const QR = (await import('qrcode')).default
      const { data: tokenRow } = await supabase.from('qr_tokens').select('token').eq('registration_id', reg.id).eq('status', 'active').limit(1).maybeSingle()
      if (tokenRow) {
        const qrDataUrl = await QR.toDataURL(tokenRow.token, { width: 600, margin: 1 })
        try {
          const pdfBytes = await renderTicketPdf({
            fields: templateFields.fields as never,
            widthPx: templateFields.width_px,
            heightPx: templateFields.height_px,
            backgroundUrl: null,
            backgroundBytes,
            data,
            qrDataUrl,
          })
          attachments.push({
            filename: `${ticket.ticket_number}.pdf`,
            content: Buffer.from(pdfBytes),
            content_type: 'application/pdf',
          })
        } catch (e) {
          await supabase.from('email_logs').update({
            status: 'failed',
            attempts: log.attempts + 1,
            error_message: `Ticket PDF render failed: ${e instanceof Error ? e.message : 'unknown'}`,
          }).eq('id', log.id)
          failed += 1
          continue
        }
      }
    }

    const result = await provider.send({
      from_name: job.from_name,
      from: job.from_address,
      reply_to: job.reply_to ?? undefined,
      to: log.to_email,
      cc: job.cc ? job.cc.split(',').map((s: string) => s.trim()).filter(Boolean) : undefined,
      bcc: job.bcc ? job.bcc.split(',').map((s: string) => s.trim()).filter(Boolean) : undefined,
      subject: renderPlaceholders(job.subject, data).text,
      html,
      text,
      attachments,
    })

    if (result.ok) {
      // provider 'accepted' ≠ delivered; delivery updates arrive via webhook
      await supabase.from('email_logs').update({
        status: 'sent',
        attempts: log.attempts + 1,
        provider_message_id: result.providerMessageId,
        sent_at: new Date().toISOString(),
      }).eq('id', log.id)
      sent += 1
    } else {
      const giveUp = log.attempts >= 2
      await supabase.from('email_logs').update({
        status: giveUp ? 'failed' : 'pending',
        attempts: log.attempts + 1,
        error_message: result.error,
      }).eq('id', log.id)
      failed += 1
    }
  }

  // job finished?
  const { count: remaining } = await supabase
    .from('email_logs')
    .select('id', { count: 'exact', head: true })
    .eq('job_id', job.id)
    .in('status', ['pending', 'queued'])

  const { data: counts } = await supabase.from('email_logs').select('status').eq('job_id', job.id)
  const all = counts ?? []
  const done = all.filter((l) => l.status === 'sent' || l.status === 'delivered').length
  const failedCount = all.filter((l) => l.status === 'failed').length

  if ((remaining ?? 0) === 0) {
    await supabase.from('email_jobs').update({
      status: failedCount > 0 && done === 0 ? 'failed' : 'completed',
      processed: done,
      failed: failedCount,
      finished_at: new Date().toISOString(),
    }).eq('id', job.id)
  } else {
    await supabase.from('email_jobs').update({ status: 'pending', processed: done, failed: failedCount }).eq('id', job.id)
  }

  return NextResponse.json({ ok: true, sent, failed, remaining: remaining ?? 0 })
}

export async function GET(request: NextRequest) {
  // cron protection: Vercel sends Authorization: Bearer <CRON_SECRET>
  const auth = request.headers.get('authorization')
  const secret = process.env.CRON_SECRET
  if (secret && auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return processJobs()
}

export async function POST(request: NextRequest) {
  // manual trigger: an authenticated admin session works too (the "Run worker
  // now" button calls this from the browser, without the cron secret)
  const user = await getSessionUser()
  if (user && isAdminRole(user.role)) return processJobs()
  return GET(request)
}
