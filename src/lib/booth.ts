/**
 * Pure photo-booth helpers — no DOM, so they are unit-testable. The boomerang
 * rule: play the captured frames forward, then reverse them, without repeating
 * the first and last frame (that pause is what makes it read as a boomerang
 * rather than a looping video).
 */

export const BOOMERANG_FRAMES = 10
export const BOOMERANG_INTERVAL_MS = 90

/** Forward + reverse sequence: [1,2,3] -> [1,2,3,2] */
export function buildBoomerangSequence<T>(frames: T[]): T[] {
  if (frames.length < 2) return [...frames]
  return [...frames, ...frames.slice(1, -1).reverse()]
}

/** Per-frame delay so a full fwd+rev loop lasts ~1.6 s regardless of count. */
export function frameDelayMs(frameCount: number): number {
  const seqLen = Math.max(1, buildBoomerangSequence(new Array(frameCount)).length)
  return Math.max(50, Math.round(1600 / seqLen))
}

/** cover-fit: largest centered rect with the source aspect that fills dw×dh. */
export function coverFit(
  sw: number,
  sh: number,
  dw: number,
  dh: number
): { x: number; y: number; w: number; h: number } {
  const s = Math.max(dw / sw, dh / sh)
  const w = sw * s
  const h = sh * s
  return { x: (dw - w) / 2, y: (dh - h) / 2, w, h }
}

/** CSS font stack for a template field family (canvas + preview agree on it). */
export function boothFontCss(fontFamily?: string | null): string {
  if (fontFamily === 'times') return '"Times New Roman", Times, serif'
  if (fontFamily === 'courier') return '"Courier New", Courier, monospace'
  return 'Helvetica, Arial, sans-serif'
}

/**
 * Render text for a booth field: resolves `{{placeholder}}` tokens from data
 * (event_name, event_date, event_venue, …); anything else is literal text the
 * operator typed on purpose.
 */
export function boothText(placeholder: string, data: Record<string, string>): string {
  const m = /^\{\{\s*([a-z_]+)\s*\}\}$/.exec(placeholder.trim())
  if (m && data[m[1]] !== undefined) return data[m[1]]
  return placeholder
}
