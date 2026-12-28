/**
 * Local-first persistence for the photo booth.
 *
 * The booth database objects (the 'booth' value on template_kind, the
 * booth_shots table, the 'booth' storage bucket) are created by
 * supabase/migrations/0004_booth.sql. Until that migration has been run on
 * the live database, the booth still works end-to-end:
 *
 *   - outputs are uploaded to the always-available 'templates' bucket
 *     (created by migration 0001) under a dedicated 'booth-sets/' prefix —
 *     its public-read / admin-write policies already cover those paths;
 *   - booth templates and gallery rows live in localStorage on this device.
 *
 * The moment migration 0004 runs, the app detects the DB objects and uses
 * them instead; saved local rows stay visible thanks to the gallery merge.
 */

export interface LocalShotRow {
  id: string
  kind: string
  frames: number
  public_url: string
  created_at: string
}

export interface LocalBoothTemplate {
  id?: string
  kind: 'booth'
  name: string
  event_id: string | null
  background_url: string | null
  width_px: number
  height_px: number
  fields: unknown[]
}

function store(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage
  } catch {
    /* private mode / disabled storage — degrade to no persistence */
  }
  return null
}

function read<T>(key: string, fallback: T): T {
  const s = store()
  if (!s) return fallback
  try {
    const raw = s.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown): void {
  const s = store()
  if (!s) return
  try {
    s.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or unavailable — in-memory session still works */
  }
}

const shotsKey = (eventId: string) => `booth-shots:${eventId}`
const templatesKey = (eventId: string) => `booth-templates:${eventId}`

export function loadLocalShots(eventId: string): LocalShotRow[] {
  return read<LocalShotRow[]>(shotsKey(eventId), [])
}

export function addLocalShot(eventId: string, row: LocalShotRow): void {
  write(shotsKey(eventId), [row, ...loadLocalShots(eventId)].slice(0, 60))
}

export function loadLocalTemplates(eventId: string): LocalBoothTemplate[] {
  return read<LocalBoothTemplate[]>(templatesKey(eventId), [])
}

/** Insert-or-update by id; generates an id when missing. Returns the stored template. */
export function upsertLocalTemplate(eventId: string, tpl: LocalBoothTemplate): LocalBoothTemplate {
  const withId: LocalBoothTemplate = { ...tpl, id: tpl.id ?? `lt-${crypto.randomUUID()}` }
  const rest = loadLocalTemplates(eventId).filter((t) => t.id !== withId.id)
  write(templatesKey(eventId), [withId, ...rest].slice(0, 12))
  return withId
}

/**
 * Merge database rows with locally saved rows (newest first, de-duplicated
 * by public_url so the same upload never shows twice once the DB starts
 * recording it too).
 */
export function mergeShots(dbShots: LocalShotRow[], localShots: LocalShotRow[], limit = 24): LocalShotRow[] {
  const seen = new Set<string>()
  const out: LocalShotRow[] = []
  const all = [...dbShots, ...localShots].sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
  for (const s of all) {
    const key = s.public_url || s.id
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
    if (out.length >= limit) break
  }
  return out
}
