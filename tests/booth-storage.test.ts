import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import {
  addLocalShot,
  loadLocalShots,
  loadLocalTemplates,
  mergeShots,
  upsertLocalTemplate,
} from '@/lib/booth-storage'

function installMemoryStorage(): Map<string, string> {
  const mem = new Map<string, string>()
  ;(globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
      removeItem: (k: string) => void mem.delete(k),
    },
  }
  return mem
}

beforeEach(() => installMemoryStorage())
afterEach(() => {
  delete (globalThis as unknown as { window?: unknown }).window
})

const shot = (url: string, at = '2026-01-01T00:00:00Z') => ({
  id: url,
  kind: 'photo',
  frames: 1,
  public_url: url,
  created_at: at,
})

describe('mergeShots (gallery merge: DB rows + local rows)', () => {
  it('de-duplicates the same upload appearing in both sources (by public_url)', () => {
    const db = [shot('a', '2026-01-02T00:00:00Z'), shot('b', '2026-01-01T00:00:00Z')]
    const local = [shot('a', '2026-01-02T00:00:00Z'), shot('c', '2026-01-03T00:00:00Z')]
    const merged = mergeShots(db, local)
    expect(merged.map((s) => s.public_url)).toEqual(['c', 'a', 'b'])
  })

  it('keeps newest first and honours the limit', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => shot(`u${n}`, `2026-01-0${n}T00:00:00Z`))
    const merged = mergeShots([], rows, 3)
    expect(merged.map((s) => s.public_url)).toEqual(['u5', 'u4', 'u3'])
  })

  it('handles both sources empty', () => {
    expect(mergeShots([], [])).toEqual([])
  })
})

describe('localStorage persistence (booth works without migration 0004)', () => {
  it('round-trips a saved shot and keeps newest first', () => {
    addLocalShot('ev1', shot('u1', '2026-01-01T00:00:00Z'))
    addLocalShot('ev1', shot('u2', '2026-01-02T00:00:00Z'))
    const loaded = loadLocalShots('ev1')
    expect(loaded.map((s) => s.public_url)).toEqual(['u2', 'u1'])
    expect(loadLocalShots('ev2')).toEqual([]) // scoped per event
  })

  it('upserts templates: generates an id, then updates in place', () => {
    const first = upsertLocalTemplate('ev1', {
      kind: 'booth',
      name: 'Booth template',
      event_id: null,
      background_url: null,
      width_px: 1000,
      height_px: 1400,
      fields: [],
    })
    expect(first.id).toBeTruthy()
    const renamed = upsertLocalTemplate('ev1', { ...first, name: 'Renamed' })
    expect(renamed.id).toBe(first.id)
    const all = loadLocalTemplates('ev1')
    expect(all).toHaveLength(1)
    expect(all[0].name).toBe('Renamed')
  })

  it('keeps at most 12 templates (most recent first)', () => {
    for (let i = 0; i < 14; i++) {
      upsertLocalTemplate('ev1', {
        kind: 'booth',
        name: `T${i}`,
        event_id: null,
        background_url: null,
        width_px: 1000,
        height_px: 1400,
        fields: [],
      })
    }
    const all = loadLocalTemplates('ev1')
    expect(all).toHaveLength(12)
    expect(all[0].name).toBe('T13') // newest first
  })
})
