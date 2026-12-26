import { redirect } from 'next/navigation'
import { createServerSupabase } from '@/lib/supabase/server'

export type AppRole =
  | 'super_admin'
  | 'system_admin'
  | 'event_admin'
  | 'volunteer_manager'
  | 'volunteer'

export interface SessionUser {
  id: string
  email: string
  fullName: string
  role: AppRole | null
  mustChangePassword: boolean
}

/** Resolve the current session + role. Role comes from the DB (server-side), never the client. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const supabase = await createServerSupabase()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return null

  // profile and role lookups are independent — run them in parallel
  const [profileRes, roleRes] = await Promise.all([
    supabase.from('profiles').select('full_name, must_change_password, is_active').eq('id', user.id).single(),
    supabase.from('user_roles').select('role').eq('user_id', user.id).eq('is_active', true).limit(1).maybeSingle(),
  ])
  const profile = profileRes.data
  if (!profile?.is_active) return null

  return {
    id: user.id,
    email: user.email ?? '',
    fullName: profile.full_name ?? '',
    role: (roleRes.data?.role as AppRole) ?? null,
    mustChangePassword: profile.must_change_password ?? false,
  }
}

/** Guard for admin pages. Volunteers are sent to their scanner route instead. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await getSessionUser()
  if (!user) redirect('/login')
  if (user.role === 'volunteer' || user.role === 'volunteer_manager') {
    redirect('/volunteer')
  }
  if (!user.role) redirect('/login')
  // accounts created with an auto-generated password must set a new one first
  if (user.mustChangePassword) redirect('/update-password')
  return user
}

export async function requireSuperAdmin(): Promise<SessionUser> {
  const user = await requireAdmin()
  if (user.role !== 'super_admin') redirect('/dashboard')
  return user
}

export const isAdminRole = (role: AppRole | null) =>
  role === 'super_admin' || role === 'system_admin' || role === 'event_admin'
