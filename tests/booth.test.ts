import { describe, it, expect } from 'vitest'
import {
  BOOMERANG_FRAMES,
  buildBoomerangSequence,
  coverFit,
  frameDelayMs,
  boothFontCss,
  boothText,
} from '@/lib/booth'

describe('buildBoomerangSequence (forward then reverse, no doubled endpoints)', () => {
  it('plays forward then reverses without repeating first and last frames', () => {
    expect(buildBoomerangSequence([1, 2, 3, 4])).toEqual([1, 2, 3, 4, 3, 2])
    expect(buildBoomerangSequence(['a', 'b', 'c'])).toEqual(['a', 'b', 'c', 'b'])
  })

  it('is a real loop: the frame after the last equals the first', () => {
    const seq = buildBoomerangSequence([1, 2, 3])
    expect(seq[seq.length - 1]).toBe(2) // reversed pass stops before the first frame
  })

  it('handles degenerate inputs', () => {
    expect(buildBoomerangSequence([])).toEqual([])
    expect(buildBoomerangSequence([1])).toEqual([1])
    expect(buildBoomerangSequence([1, 2])).toEqual([1, 2]) // nothing to reverse between the frames
  })

  it('produces 2n-2 frames for n captures', () => {
    expect(buildBoomerangSequence(new Array(BOOMERANG_FRAMES)).length).toBe(BOOMERANG_FRAMES * 2 - 2)
  })
})

describe('frameDelayMs', () => {
  it('keeps a full fwd+rev loop around ~1.6 s', () => {
    const seqLen = BOOMERANG_FRAMES * 2 - 2
    expect(frameDelayMs(BOOMERANG_FRAMES) * seqLen).toBeGreaterThanOrEqual(1500)
    expect(frameDelayMs(BOOMERANG_FRAMES) * seqLen).toBeLessThanOrEqual(1700)
  })

  it('never drops below a 50 ms floor', () => {
    expect(frameDelayMs(200)).toBeGreaterThanOrEqual(50)
  })
})

describe('coverFit', () => {
  it('fills the destination and centers (same aspect)', () => {
    expect(coverFit(1000, 500, 200, 100)).toEqual({ x: 0, y: 0, w: 200, h: 100 })
  })

  it('crops the wider source and centers horizontally', () => {
    // source 2:1 into 1:1 slot -> scale by height, crop left/right
    const r = coverFit(2000, 1000, 500, 500)
    expect(r).toEqual({ x: -250, y: 0, w: 1000, h: 500 })
  })

  it('crops the taller source and centers vertically', () => {
    const r = coverFit(1000, 2000, 500, 500)
    expect(r).toEqual({ x: 0, y: -250, w: 500, h: 1000 })
  })
})

describe('boothFontCss', () => {
  it('maps families and falls back to Helvetica', () => {
    expect(boothFontCss('times')).toContain('Times New Roman')
    expect(boothFontCss('courier')).toContain('Courier New')
    expect(boothFontCss('helvetica')).toContain('Helvetica')
    expect(boothFontCss(null)).toContain('Helvetica')
    expect(boothFontCss('comic-sans')).toContain('Helvetica')
  })
})

describe('boothText', () => {
  const data = { event_name: 'ITSO 2026', event_date: 'Dec 27, 2026', event_venue: 'Main Hall' }

  it('resolves {{token}} placeholders from event data', () => {
    expect(boothText('{{event_name}}', data)).toBe('ITSO 2026')
    expect(boothText('{{ event_venue }}', data)).toBe('Main Hall')
  })

  it('keeps literal caption text as typed', () => {
    expect(boothText('Team Kayumanggi', data)).toBe('Team Kayumanggi')
  })

  it('falls back to the raw text for unknown tokens', () => {
    expect(boothText('{{unknown}}', data)).toBe('{{unknown}}')
  })
})
