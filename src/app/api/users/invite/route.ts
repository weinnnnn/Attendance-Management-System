import { NextResponse, type NextRequest } from 'next/server'
import { getSessionUser } from '@/lib/rbac'

/**
 * Invite an administrator (super admin only). Creates the auth user via the
 * server-side service client and assigns the chosen role. Passwords are set
 * by the invitee through the invite link — never hardcoded.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (user?.role !== 'super_admin') {
    return NextResponse.json({ error: 'Only super admins can invite administrators' }, { status: 403 })
  }

  const body = (await request.json()) as {
    email: string
    full_name: string
    role: 'super_admin' | 'system_admin' | 'event_admin' | 'volunteer_manager'
  }

  const { createServiceClient } = await import('@/lib/supabase/admin')
  const admin = createServiceClient()

  const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(body.email, {
    redirectTo: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/auth/callback?next=/update-password`,
  })
  if (inviteErr) {
    const { data: found } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const existing = found?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())
    if (!existing) return NextResponse.json({ error: inviteErr.message }, { status: 400 })
    // existing user: assign role only
    await admin.from('profiles').upsert({ id: existing.id, full_name: body.full_name }, { onConflict: 'id' })
    await admin.from('user_roles').upsert({ user_id: existing.id, role: body.role }, { onConflict: 'user_id' })
    return NextResponse.json({ ok: true, invite_link: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/login`, existing_user: true })
  }

  const authUser = invited.user!
  await admin.from('profiles').upsert({ id: authUser.id, full_name: body.full_name }, { onConflict: 'id' })
  await admin.from('user_roles').upsert({ user_id: authUser.id, role: body.role }, { onConflict: 'user_id' })

  return NextResponse.json({
    ok: true,
    invite_link: (invited as unknown as { action_link?: string }).action_link ?? `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/login`,
  })
}
