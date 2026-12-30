import { NextResponse, type NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/admin'
import { getSessionUser, isAdminRole } from '@/lib/rbac'
import { resolveProvider } from '@/lib/email/provider'
import { buildPlaceholderData, renderPlaceholders } from '@/lib/placeholders'
import { renderTicketPdf } from '@/lib/ticket-pdf'

export const maxDuration = 60

const BATCH = 25 // rate-limit friendly
const MAX_BATCHES_PER_RUN = 20 // up to 500 emails per invocation
const BATCH_PAUSE_MS = 250 // stay well under provider burst limits
/** A job left 'processing' longer than this is treated as abandoned (crashed run). */
const STALE_PROCESSING_MS = 15 * 60 * 1000

/**
 * Email worker — invoked by Vercel Cron (daily on Hobby) or manually by an admin.
 * Runs with the service role because queued jobs must be processed outside any
 * single user's RLS scope; it only touches email_jobs/email_logs and reads
 * registration data for placeholder resolution.
 *
 * Each invocation drains the oldest pending job completely (batch by batch,
 * up to MAX_BATCHES_PER_RUN) instead of sending only 25 and leaving the rest
 * stuck until the next cron run.
 */
async function processJobs() {
  const supabase = createServiceClient()

  let totalSent = 0
  let totalFailed = 0
  let totalRemaining = 0
  const jobErrors: string[] = []

  // Safety net: the cron and an admin's "Run worker now" can overlap, and a
  // run can be killed mid-flight. Re-queue anything stuck in 'processing'.
  await supabase
    .from('email_jobs')
    .update({ status: 'pending' })
    .eq('status', 'processing')
    .lt('started_at', new Date(Date.now() - STALE_PROCESSING_MS).toISOString())

  for (let jobNo = 0; jobNo < 3; jobNo++) {
    // claim one pending job (oldest first)
    const { data: jobs } = await supabase
      .from('email_jobs')
      .select('id, event_id, provider, from_name, from_address, reply_to, cc, bcc, subject, body_html, body_text, attachment_kind, status')
      .eq('status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1)
    const job = jobs?.[0]
    if (!job) break

    // Atomic claim: the status flip only lands if the job is still 'pending'.
    // If another worker claimed it first we stop here — otherwise two workers
    // would send the same batch twice.
    const { data: claimed } = await supabase
      .from('email_jobs')
      .update({ status: 'processing', started_at: new Date().toISOString() })
      .eq('id', job.id)
      .eq('status', 'pending')
      .select('id')
    if (!claimed?.length) break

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

    let provider
    try {
      provider = resolveProvider(job.provider)
    } catch (e) {
      // One mis-configured job must not block the jobs queued behind it
      // (they may use a different provider) — mark it and move on.
      const message = e instanceof Error ? e.message : 'provider config error'
      await supabase.from('email_jobs').update({ status: 'failed', finished_at: new Date().toISOString() }).eq('id', job.id)
      jobErrors.push(`Job ${job.id}: ${message}`)
      continue
    }

    let sent = 0
    let failed = 0
    let batches = 0
    let logs: Awaited<ReturnType<typeof fetchLogs>> | null = null
    do {
      if (batches > 0) await new Promise((r) => setTimeout(r, BATCH_PAUSE_MS))
      logs = await fetchLogs(supabase, job.id)
      if (!logs.length) break
      batches += 1

      for (const log of logs) {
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
    } while (logs.length === BATCH && batches < MAX_BATCHES_PER_RUN)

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

    totalSent += sent
    totalFailed += failed
    // Report what is still waiting overall — not a running sum, which would
    // double-count a job that was revisited for its retry attempts.
    totalRemaining = remaining ?? 0
  }

  return NextResponse.json(
    jobErrors.length
      ? { ok: false, error: jobErrors.join('; '), sent: totalSent, failed: totalFailed, remaining: totalRemaining }
      : { ok: true, sent: totalSent, failed: totalFailed, remaining: totalRemaining }
  )
}

type EmailLogRow = { id: string; registration_id: string; to_email: string; attempts: number }

async function fetchLogs(supabase: ReturnType<typeof createServiceClient>, jobId: string): Promise<EmailLogRow[]> {
  const { data: logs } = await supabase
    .from('email_logs')
    .select('id, registration_id, to_email, attempts')
    .eq('job_id', jobId)
    .in('status', ['pending', 'queued'])
    .lt('attempts', 3)
    .order('created_at')
    .limit(BATCH)
  return (logs ?? []) as EmailLogRow[]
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
