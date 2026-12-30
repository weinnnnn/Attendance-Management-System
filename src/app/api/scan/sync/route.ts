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

  // Malformed items are answered per-item instead of reaching the RPC: a
  // non-uuid client_tx_id used to abort the WHOLE batch with a 500, so the
  // device queue retried it forever. Timestamps in the future are rejected
  // outright — an offline scan can never legitimately have happened yet.
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  const FUTURE_TOLERANCE_MS = 5 * 60 * 1000
  const rejected: { client_tx_id: string; status: string; message: string }[] = []
  const valid: QueuedScan[] = []
  for (const item of body.items) {
    if (typeof item.client_tx_id !== 'string' || !UUID_RE.test(item.client_tx_id)) {
      rejected.push({ client_tx_id: String(item.client_tx_id ?? ''), status: 'rejected', message: 'Invalid transaction id — scan discarded.' })
      continue
    }
    const at = Date.parse(item.scanned_at ?? '')
    if (!Number.isFinite(at)) {
      rejected.push({ client_tx_id: item.client_tx_id, status: 'rejected', message: 'Invalid scan timestamp — scan discarded.' })
      continue
    }
    if (at > Date.now() + FUTURE_TOLERANCE_MS) {
      rejected.push({ client_tx_id: item.client_tx_id, status: 'conflict', message: 'Scan timestamp is in the future (check the device clock) — flagged for review.' })
      continue
    }
    valid.push(item)
  }

  if (!valid.length) {
    return NextResponse.json({ status: 'error', confirmed: 0, conflict: rejected.length, rejected: 0, results: rejected })
  }

  const supabase = await createServerSupabase()
  const { data, error } = await supabase.rpc('sync_offline_batch', {
    p_event: body.event_id,
    p_device_uuid: body.device_id,
    p_items: valid.map((i) => ({
      client_tx_id: i.client_tx_id,
      token: i.token,
      scan_type: i.scan_type,
      scanned_at: i.scanned_at,
    })),
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const merged = (data ?? {}) as Record<string, unknown>
  return NextResponse.json({ ...merged, results: [...rejected, ...((merged.results as unknown[]) ?? [])] })
}
