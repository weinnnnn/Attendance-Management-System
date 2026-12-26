import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser } from '@/lib/rbac'

/**
 * Online scan endpoint. The server (record_scan RPC) is authoritative:
 * row-locking serializes concurrent scans; alternation, cooldown, revocation
 * and event association are all validated server-side.
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ status: 'invalid_qr', message: 'Not authenticated' }, { status: 401 })

  const body = (await request.json()) as { token: string; event_id: string; device_id?: string }
  if (!body.token || !body.event_id) {
    return NextResponse.json({ status: 'invalid_qr', message: 'Missing token or event' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('record_scan', {
    p_token: body.token,
    p_event: body.event_id,
    p_device_uuid: body.device_id ?? null,
    p_source: 'online',
  })
  if (error) return NextResponse.json({ status: 'error', message: error.message }, { status: 500 })
  return NextResponse.json(data)
}
