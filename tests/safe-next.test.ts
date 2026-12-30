import { describe, it, expect } from 'vitest'
import { safeNext } from '@/lib/safe-next'

describe('safeNext (redirect target after login)', () => {
  it('allows same-app paths', () => {
    expect(safeNext('/dashboard')).toBe('/dashboard')
    expect(safeNext('/events/abc?tab=tickets')).toBe('/events/abc?tab=tickets')
  })

  it('falls back when the target is missing or relative', () => {
    expect(safeNext(null)).toBe('/dashboard')
    expect(safeNext('')).toBe('/dashboard')
    expect(safeNext('dashboard')).toBe('/dashboard')
  })

  it('blocks protocol-relative and backslash variants of off-site redirects', () => {
    expect(safeNext('//evil.example')).toBe('/dashboard')
    expect(safeNext('/\\evil.example')).toBe('/dashboard')
    expect(safeNext('\\\\evil.example')).toBe('/dashboard')
    expect(safeNext('https://evil.example')).toBe('/dashboard')
  })

  it('does not bounce back to the auth pages', () => {
    expect(safeNext('/login?next=/login')).toBe('/dashboard')
    expect(safeNext('/auth/callback')).toBe('/dashboard')
  })
})
