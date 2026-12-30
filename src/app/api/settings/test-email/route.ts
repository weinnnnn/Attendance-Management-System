import { NextResponse } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser } from '@/lib/rbac'
import { resolveProvider } from '@/lib/email/provider'

/**
 * Send one real message through the provider selected in System Settings, to
 * the organization address — the end-to-end proof that the provider's env vars
 * are live on this deployment (config errors come back verbatim). Super admins
 * only; the recipient is never client-supplied, so this can't be used as an
 * open relay.
 */
export async function POST() {
  const user = await getSessionUser()
  if (!user || user.role !== 'super_admin') {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }
  const supabase = await createServerSupabase()
  const { data: settings } = await supabase
    .from('system_settings')
    .select('org_name, org_email, default_sender_name, email_provider')
    .eq('id', 1)
    .maybeSingle()
  const to = settings?.org_email?.trim()
  if (!to) return NextResponse.json({ error: 'Set the Organization email first — the test message is sent there.' }, { status: 400 })

  const providerName = (settings?.email_provider ?? 'resend') as 'resend' | 'brevo' | 'smtp'
  let provider
  try {
    provider = resolveProvider(providerName)
  } catch (e) {
    return NextResponse.json({ error: `${providerName} is not configured on this deployment: ${e instanceof Error ? e.message : 'missing credentials'}` }, { status: 400 })
  }

  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c)
  const appName = esc(settings?.org_name ?? 'QRTAMS')
  const result = await provider.send({
    from_name: settings?.default_sender_name ?? 'QRTAMS',
    from: to,
    reply_to: to,
    to,
    subject: `QRTAMS test email (${providerName})`,
    html: `<p>This is a test message sent from <strong>${appName}</strong> on QRTAMS.</p><p>Provider: <code>${providerName}</code>. If you can read this, email delivery from this deployment is working.</p>`,
    text: `QRTAMS test email. Provider: ${providerName}. If you can read this, email delivery from this deployment is working.`,
  })

  if (!result.ok) {
    return NextResponse.json({ ok: false, error: result.error ?? 'The provider rejected the message.' }, { status: 502 })
  }
  return NextResponse.json({ ok: true, provider: providerName, to, message_id: result.providerMessageId ?? null })
}
