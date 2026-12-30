import { NextResponse, type NextRequest } from 'next/server'
import { getSessionUser } from '@/lib/rbac'
import { resolveProvider } from '@/lib/email/provider'

const APP_URL = process.env.NEXT_PUBLIC_APP_URL ?? ''

/** Human-friendly temporary password: 3 groups of 4 unambiguous characters. */
function generatePassword(): string {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const pick = () => Array.from(crypto.getRandomValues(new Uint8Array(4)))
    .map((n) => alphabet[n % alphabet.length]).join('')
  return `${pick()}-${pick()}-${pick()}`
}

interface InviteBody {
  email: string
  full_name: string
  role: 'super_admin' | 'system_admin' | 'event_admin' | 'volunteer_manager' | 'volunteer'
  action?: 'invite' | 'reset_password'
}

/**
 * Administrator & volunteer accounts (super admin only). The account is
 * created with an auto-generated password that is emailed directly to the
 * user — no invite link juggling. On first login the app forces a password
 * change (profiles.must_change_password). If the email provider rejects the
 * send (e.g. unverified domain / test mode), the password is returned in the
 * response so the admin can hand it over themselves.
 */
export async function POST(request: NextRequest) {
  const caller = await getSessionUser()
  if (caller?.role !== 'super_admin') {
    return NextResponse.json({ error: 'Only super admins can manage administrator accounts' }, { status: 403 })
  }

  const body = (await request.json()) as InviteBody
  const action = body.action ?? 'invite'
  if (!body.email?.includes('@')) return NextResponse.json({ error: 'A valid email is required' }, { status: 400 })
  if (action === 'invite' && !body.full_name?.trim()) {
    return NextResponse.json({ error: 'Full name is required' }, { status: 400 })
  }

  const { createServiceClient } = await import('@/lib/supabase/admin')
  const admin = createServiceClient()
  const password = generatePassword()

  let userId: string
  let existing = false

  if (action === 'reset_password') {
    // password reset for an existing account: find by email
    const { data: found, error: listErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
    if (listErr) return NextResponse.json({ error: listErr.message }, { status: 500 })
    const match = found?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())
    if (!match) return NextResponse.json({ error: 'No account with that email' }, { status: 404 })
    const { error: updErr } = await admin.auth.admin.updateUserById(match.id, { password })
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 400 })
    userId = match.id
    existing = true
    await admin.from('profiles').update({ must_change_password: true }).eq('id', userId)
  } else {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: body.email,
      password,
      email_confirm: true,
      user_metadata: { full_name: body.full_name },
    })
    if (createErr) {
      const { data: found } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      const existingUser = found?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())
      if (!existingUser) return NextResponse.json({ error: createErr.message }, { status: 400 })
      // already exists: treat as role assignment only, keep their password
      userId = existingUser.id
      existing = true
      await admin.from('user_roles').upsert(
        { user_id: userId, role: body.role, is_active: true },
        { onConflict: 'user_id' }
      )
      await admin.from('profiles').update({ full_name: body.full_name }).eq('id', userId)
      return NextResponse.json({ ok: true, existing: true, email_sent: false, message: 'User already exists — role assigned.' })
    }
    userId = created.user!.id
    await admin.from('profiles').upsert(
      { id: userId, full_name: body.full_name, must_change_password: true },
      { onConflict: 'id' }
    )
    await admin.from('user_roles').upsert(
      { user_id: userId, role: body.role, is_active: true },
      { onConflict: 'user_id' }
    )
  }

  // email the credentials directly from the server
  // provider follows System Settings (resend/brevo/smtp) — switch on the
  // Settings page; credentials live in server env vars
  const { data: settings } = await admin.from('system_settings').select('org_email, default_sender_name, email_provider').maybeSingle()
  const fromAddress = settings?.org_email ?? process.env.RESEND_FROM ?? 'onboarding@resend.dev'
  const fromName = settings?.default_sender_name ?? 'Events Team'

  let emailSent = false
  let emailError: string | null = null
  try {
    const provider = resolveProvider(settings?.email_provider ?? 'resend')
    const result = await provider.send({
      from_name: fromName,
      from: fromAddress,
      to: body.email,
      subject: existing && action === 'reset_password' ? 'Your password has been reset' : 'Your account is ready',
      html: `
        <p>Hello${body.full_name ? ` <strong>${body.full_name}</strong>` : ''},</p>
        <p>${existing && action === 'reset_password'
          ? 'Your password has been reset by an administrator. Log in with the temporary password below — the app will ask you to choose a new one immediately.'
          : 'An account has been created for you. Log in with the credentials below — the app will ask you to choose your own password immediately.'}</p>
        <p style="margin:16px 0;padding:12px;border:1px solid #ddd;border-radius:8px;font-family:monospace">
          Login: ${APP_URL || '(your app URL)'}/login<br/>
          Email: <strong>${body.email}</strong><br/>
          Temporary password: <strong>${password}</strong>
        </p>
        <p>For security, please change this password right after logging in (the app will prompt you).</p>
      `,
      text: `Your temporary password is ${password}. Log in at ${APP_URL}/login and change it right away.`,
    })
    emailSent = result.ok
    if (!result.ok) emailError = result.error ?? 'Provider rejected the send'
  } catch (e) {
    emailError = e instanceof Error ? e.message : 'Email provider not configured'
  }

  return NextResponse.json({
    ok: true,
    existing,
    email_sent: emailSent,
    email_error: emailError,
    // fallback so the admin can hand over credentials when the provider fails
    temp_password: emailSent ? undefined : password,
  })
}
