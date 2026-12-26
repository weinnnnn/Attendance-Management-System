import { describe, it, expect } from 'vitest'
import { newTxId, type QueuedScan, type QueueStore } from '@/lib/offline-queue'

/** In-memory QueueStore — same contract as the IndexedDB implementation. */
function memoryStore(): QueueStore {
  let items: QueuedScan[] = []
  return {
    async all() { return [...items] },
    async add(scan) { items.push(scan) },
    async update(id, patch) {
      items = items.map((x) => (x.client_tx_id === id ? { ...x, ...patch } : x))
    },
    async pending() { return items.filter((x) => x.status === 'pending') },
    async clearSynced() { items = items.filter((x) => x.status !== 'synced' && x.status !== 'rejected') },
  }
}

describe('offline queue contract (mirrors IndexedDB store)', () => {
  it('generates unique client_tx_ids (idempotency key)', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newTxId()))
    expect(ids.size).toBe(1000)
  })

  it('queues scans offline, marks them synced after server result, keeps conflicts visible', async () => {
    const q = memoryStore()
    await q.add({ client_tx_id: newTxId(), token: 'tok1', scan_type: 'time_in', scanned_at: '2026-01-01T00:00:00Z', status: 'pending', participant_name: 'Juan' })
    await q.add({ client_tx_id: newTxId(), token: 'tok2', scan_type: 'time_out', scanned_at: '2026-01-01T01:00:00Z', status: 'pending', participant_name: 'Maria' })
    expect(await q.pending()).toHaveLength(2)

    // server says: first confirmed, second conflicts
    const all = await q.all()
    await q.update(all[0].client_tx_id, { status: 'synced' })
    await q.update(all[1].client_tx_id, { status: 'conflict', message: 'Device recorded time_out but server expects time_in' })

    expect(await q.pending()).toHaveLength(0)
    const after = await q.all()
    expect(after.find((x) => x.participant_name === 'Maria')?.status).toBe('conflict')
  })

  it('clearSynced removes only synced items, never pending/conflict history', async () => {
    const q = memoryStore()
    await q.add({ client_tx_id: 'a', token: 't', scan_type: 'time_in', scanned_at: '', status: 'synced' })
    await q.add({ client_tx_id: 'b', token: 't', scan_type: 'time_in', scanned_at: '', status: 'pending' })
    await q.add({ client_tx_id: 'c', token: 't', scan_type: 'time_in', scanned_at: '', status: 'conflict' })
    await q.clearSynced()
    const rest = await q.all()
    expect(rest.map((x) => x.client_tx_id).sort()).toEqual(['b', 'c'])
  })
})
