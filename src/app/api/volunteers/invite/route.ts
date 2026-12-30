import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser, isAdminRole } from '@/lib/rbac'

/**
 * Invite a volunteer: creates the auth user (admin API via service role on the
 * server only), a volunteer profile, user_role and the event assignment. The
 * invite link lets the volunteer set their own password — no shared or
 * hardcoded credentials.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user || !isAdminRole(user.role)) {
    return NextResponse.json({ error: 'Not authorized' }, { status: 403 })
  }

  const body = (await request.json()) as {
    event_id: string
    email: string
    full_name: string
    label: string
    can_correct?: boolean
  }

  const supabase = await createServerSupabase()
  const { data: event } = await supabase.from('events').select('id').eq('id', body.event_id).single()
  if (!event) return NextResponse.json({ error: 'Event not found or not authorized' }, { status: 403 })

  // auth admin operations require the service role — server-side only
  const { createServiceClient } = await import('@/lib/supabase/admin')
  const admin = createServiceClient()

  // existing user?
  const { data: users } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
  let authUser = users?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())

  let inviteLink: string | null = null
  if (authUser) {
    // existing account: no re-invite; assignment only
  } else {
    const { data: invited, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(body.email, {
      redirectTo: `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/auth/callback?next=/update-password`,
    })
    if (inviteErr) {
      // user may already exist — try to find them
      const { data: found } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
      authUser = found?.users.find((u) => u.email?.toLowerCase() === body.email.toLowerCase())
      if (!authUser) return NextResponse.json({ error: inviteErr.message }, { status: 400 })
    } else {
      authUser = invited.user
      // action_link is the invite URL returned by Supabase
      inviteLink = (invited as unknown as { action_link?: string }).action_link ?? null
    }
  }
  if (!authUser) return NextResponse.json({ error: 'Could not resolve the user' }, { status: 500 })

  const service = admin

  // profile, role, volunteer record, assignment (service client; still validated)
  await service.from('profiles').upsert({ id: authUser.id, full_name: body.full_name }, { onConflict: 'id' })
  // Role: grant 'volunteer' only to accounts without a role. Inviting an
  // existing admin as a volunteer must never demote them (it used to lock the
  // admin out of every admin page).
  const { data: existingRole } = await service.from('user_roles').select('role').eq('user_id', authUser.id).maybeSingle()
  if (!existingRole) {
    const { error: roleErr } = await service
      .from('user_roles')
      .upsert({ user_id: authUser.id, role: 'volunteer' }, { onConflict: 'user_id' })
    if (roleErr) return NextResponse.json({ error: roleErr.message }, { status: 500 })
  }
  // Volunteer record: create it if missing; an already-active volunteer stays
  // active (re-inviting them to a second event used to reset them to 'invited'
  // and revoke their access to the first event).
  const { error: volErr } = await service
    .from('volunteers')
    .upsert({ user_id: authUser.id, label: body.label, status: 'invited' }, { onConflict: 'user_id', ignoreDuplicates: true })
  if (volErr) return NextResponse.json({ error: volErr.message }, { status: 500 })
  const { data: vol } = await service.from('volunteers').select('id').eq('user_id', authUser.id).single()
  if (!vol) return NextResponse.json({ error: 'Could not create the volunteer record' }, { status: 500 })

  const { error: assignErr } = await service.from('event_volunteers').upsert(
    { event_id: body.event_id, volunteer_id: vol.id, can_correct: body.can_correct ?? false, status: 'active' },
    { onConflict: 'event_id,volunteer_id' }
  )
  if (assignErr) return NextResponse.json({ error: assignErr.message }, { status: 500 })

  // if no action_link (existing user), construct the update-password route
  return NextResponse.json({
    ok: true,
    invite_link: inviteLink ?? `${process.env.NEXT_PUBLIC_APP_URL ?? ''}/update-password`,
    existing_user: !inviteLink,
  })
}
