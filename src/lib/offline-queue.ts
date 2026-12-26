/**
 * Offline scan queue — IndexedDB-backed (unit-testable via injected storage).
 * The scanner enqueues every scan locally first, then syncs when online.
 */

export interface QueuedScan {
  client_tx_id: string
  token: string
  scan_type: 'time_in' | 'time_out'
  scanned_at: string
  status: 'pending' | 'synced' | 'conflict' | 'rejected'
  participant_name?: string
  message?: string
}

export interface QueueStore {
  all(): Promise<QueuedScan[]>
  add(scan: QueuedScan): Promise<void>
  update(client_tx_id: string, patch: Partial<QueuedScan>): Promise<void>
  pending(): Promise<QueuedScan[]>
  clearSynced(): Promise<void>
}

const DB_NAME = 'qrOfflineDB'
const STORE = 'scanQueue'
const DB_VERSION = 1

/** Real IndexedDB store (browser only). */
export function createIndexedDbStore(): QueueStore {
  let dbp: Promise<IDBDatabase> | null = null
  const open = (): Promise<IDBDatabase> => {
    dbp ??= new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'client_tx_id' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    return dbp
  }

  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open()
    return new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const req = fn(t.objectStore(STORE))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  return {
    all: () => tx('readonly', (s) => s.getAll() as IDBRequest<QueuedScan[]>),
    add: (scan) => tx('readwrite', (s) => s.put(scan) as IDBRequest<IDBValidKey>).then(() => undefined),
    update: (id, patch) =>
      tx('readonly', (s) => s.get(id) as IDBRequest<QueuedScan | undefined>).then(async (cur) => {
        if (cur) await tx('readwrite', (s) => s.put({ ...cur, ...patch }) as IDBRequest<IDBValidKey>)
      }),
    pending: async () => (await tx('readonly', (s) => s.getAll() as IDBRequest<QueuedScan[]>)).filter((x) => x.status === 'pending'),
    clearSynced: async () => {
      const all = await tx('readonly', (s) => s.getAll() as IDBRequest<QueuedScan[]>)
      const db = await open()
      const t = db.transaction(STORE, 'readwrite')
      const store = t.objectStore(STORE)
      // remove only fully synced items; conflicts stay visible until reviewed
      for (const item of all.filter((x) => x.status === 'synced' || x.status === 'rejected')) store.delete(item.client_tx_id)
    },
  }
}

export function newTxId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `tx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** Persisted device id for device tracking / audit. */
export async function getDeviceId(): Promise<string> {
  const KEY = 'qrtams_device_id'
  let id = localStorage.getItem(KEY)
  if (!id) {
    id = newTxId()
    localStorage.setItem(KEY, id)
  }
  return id
}
