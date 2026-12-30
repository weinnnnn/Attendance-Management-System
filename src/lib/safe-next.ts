/**
 * Sanitise a user-supplied redirect target (`?next=`). Only a same-app path is
 * allowed: it must start with a single "/" — "//host" and "/\host" are
 * protocol-relative URLs that browsers resolve to another site.
 */
export function safeNext(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next) return fallback
  if (!next.startsWith('/')) return fallback
  if (next.startsWith('//') || next.startsWith('/\\')) return fallback
  if (next.startsWith('/login') || next.startsWith('/auth')) return fallback
  return next
}
