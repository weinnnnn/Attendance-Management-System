import { NextResponse, type NextRequest } from 'next/server'
import { createServerSupabase } from '@/lib/supabase/server'
import { getSessionUser } from '@/lib/rbac'
import type { QueuedScan } from '@/lib/offline-queue'

/**
 * Offline sync endpoint: submits queued transactions to sync_offline_batch.
 * The server validates each against authoritative state:
 *  - confirmed → consistent with the server sequence
 *  - conflict  → contradictory transition, flagged for admin review (never merged)
 *  - duplicate → client_tx_id already processed (idempotent retry)
 *  - rejected  → invalid token/event/registration
 */
export async function POST(request: NextRequest) {
  const user = await getSessionUser()
  if (!user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })

  const body = (await request.json()) as { event_id: string; device_id: string; items: QueuedScan[] }
  if (!body.event_id || !body.device_id || !Array.isArray(body.items)) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 })
  }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('sync_offline_batch', {
    p_event: body.event_id,
    p_device_uuid: body.device_id,
    p_items: body.items.map((i) => ({
      client_tx_id: i.client_tx_id,
      token: i.token,
      scan_type: i.scan_type,
      scanned_at: i.scanned_at,
    })),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json(data)
}
