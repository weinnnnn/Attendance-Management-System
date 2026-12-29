'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

/**
 * Route-level error boundary for the admin shell. Something went wrong
 * mid-navigation — show a calm, branded recovery card instead of a raw
 * crash. "Try again" re-renders the route; details stay available for
 * reporting but collapsed by default.
 */
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const router = useRouter()

  useEffect(() => {
    // Surface to browser console / error reporting integrations.
    console.error('[QRTAMS] route error:', error)
  }, [error])

  return (
    <div className="glass mx-auto max-w-lg p-8 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[rgb(255_69_58/0.12)]">
        <AlertTriangle className="h-6 w-6 text-[var(--danger)]" aria-hidden />
      </div>
      <h1 className="mt-4 text-xl font-semibold tracking-tight">This page hit a snag</h1>
      <p className="mt-2 text-sm text-[var(--muted-foreground)]">
        Something failed while loading this section. Your data is safe — try again, or navigate
        elsewhere and come back.
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <Button onClick={reset}>
          <RefreshCw className="h-4 w-4" aria-hidden /> Try again
        </Button>
        <Button variant="secondary" onClick={() => router.push('/dashboard')}>
          Go to dashboard
        </Button>
      </div>
      {error.digest ? (
        <p className="mt-6 text-xs text-[var(--muted-foreground)]">
          Reference: <code className="rounded bg-[rgb(var(--surface))] px-1.5 py-0.5">{error.digest}</code>
        </p>
      ) : null}
    </div>
  )
}
