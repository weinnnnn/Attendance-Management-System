import { NextResponse, type NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/admin'

/**
 * Delivery status webhooks (Resend: `email.delivered`/`email.bounced`,
 * Brevo: `delivered`/`hard_bounce`/`soft_bounce`). Protect with
 * EMAIL_WEBHOOK_SECRET shared header `x-webhook-secret`.
 * Provider "accepted" is never treated as confirmed delivery.
 */
export async function POST(request: NextRequest, ctx: { params: Promise<{ provider: string }> }) {
  const { provider } = await ctx.params
  if (!['resend', 'brevo', 'smtp'].includes(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 404 })
  }

  // fail closed: without a configured secret the endpoint must not accept
  // anonymous requests that can flip delivery statuses
  const secret = process.env.EMAIL_WEBHOOK_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'EMAIL_WEBHOOK_SECRET is not configured on this deployment' }, { status: 500 })
  }
  if (request.headers.get('x-webhook-secret') !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const payload = (await request.json().catch(() => null)) as
    | { type?: string; event?: string; data?: { id?: string; message_id?: string } }
    | null
  if (!payload) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })

  const messageId = payload.data?.id ?? payload.data?.message_id
  const type = payload.type ?? payload.event ?? ''
  if (!messageId) return NextResponse.json({ ok: true, ignored: 'no message id' })

  const status = /delivered/i.test(type) ? 'delivered' : /bounce|failed/i.test(type) ? 'bounced' : null
  if (!status) return NextResponse.json({ ok: true, ignored: type })

  const supabase = createServiceClient()
  const { error } = await supabase
    .from('email_logs')
    .update(
      status === 'delivered'
        ? { status: 'delivered', delivered_at: new Date().toISOString() }
        : { status: 'bounced', bounced_at: new Date().toISOString() }
    )
    .eq('provider_message_id', messageId)

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
