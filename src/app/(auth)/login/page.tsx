'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { QrCode, ScanLine, Users } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'
import { ThemeToggle } from '@/components/theme-toggle'
import { safeNext } from '@/lib/safe-next'

/** Map raw Supabase auth errors to plain, actionable language. */
function friendlyError(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Incorrect email or password. Please try again.'
  if (/email not confirmed/i.test(message)) return 'Please confirm your email address first — check your inbox.'
  if (/too many requests/i.test(message)) return 'Too many attempts. Please wait a moment and try again.'
  if (/network/i.test(message)) return 'Network problem — check your connection and try again.'
  return message
}

export default function LoginPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setLoading(true)
    const supabase = createClient()
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error || !data.user) {
      setError(friendlyError(error?.message ?? 'Login failed'))
      setLoading(false)
      return
    }
    // login history (RLS: user records own logins)
    await supabase.from('login_history').insert({
      user_id: data.user.id,
      email,
      success: true,
      user_agent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
    })
    // ensure a profile row exists
    await supabase.from('profiles').upsert({ id: data.user.id }, { onConflict: 'id', ignoreDuplicates: true })
    setLoading(false)
    // read ?next from the URL at submit time (safe for static prerendering)
    const next = new URLSearchParams(window.location.search).get('next')
    router.replace(safeNext(next))
    router.refresh()
  }

  return (
    <main className="relative flex min-h-dvh items-center justify-center p-4">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>

      <div className="grid w-full max-w-4xl gap-8 lg:grid-cols-2 lg:items-center">
        {/* ---- brand panel (desktop) ---- */}
        <div className="hidden lg:block">
          <div className="flex items-center gap-3">
            <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--primary)] text-lg font-bold text-white">Q</span>
            <p className="text-xl font-semibold tracking-tight">QRTAMS</p>
          </div>
          <h1 className="mt-6 text-3xl font-semibold leading-tight tracking-tight">
            Run flawless events,
            <br />
            from registration
            <br />
            to certificates.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-[var(--muted-foreground)]">
            Multi-event QR ticketing and attendance management — imports, ticket design, personalized
            email delivery, live scanning and qualification, in one platform.
          </p>
          <ul className="mt-6 space-y-3 text-sm">
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[rgb(10_132_255/0.12)]">
                <QrCode className="h-4 w-4 text-[var(--primary)]" aria-hidden />
              </span>
              QR tickets with your own template and photos
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[rgb(48_209_88/0.14)]">
                <ScanLine className="h-4 w-4 text-[var(--success)]" aria-hidden />
              </span>
              Offline-capable time-in / time-out scanning
            </li>
            <li className="flex items-center gap-3">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[rgb(255_159_10/0.14)]">
                <Users className="h-4 w-4 text-[var(--warning)]" aria-hidden />
              </span>
              Automatic qualification and document issuance
            </li>
          </ul>
        </div>

        {/* ---- sign-in card ---- */}
        <div className="glass mx-auto w-full max-w-sm p-8">
          <div className="mb-6 flex items-center gap-3 lg:hidden">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--primary)] text-sm font-bold text-white">Q</span>
            <p className="text-lg font-semibold tracking-tight">QRTAMS</p>
          </div>
          <h2 className="text-xl font-semibold tracking-tight">Sign in</h2>
          <p className="mt-1 text-sm text-[var(--muted-foreground)]">Welcome back — enter your credentials to continue.</p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <Field label="Email" htmlFor="email">
              <Input id="email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Password" htmlFor="password">
              <Input id="password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </Field>
            {error ? (
              <p role="alert" className="text-sm text-[var(--danger)]">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
          <a href="/reset-password" className="mt-4 block text-center text-sm text-[var(--primary)] underline-offset-4 hover:underline">
            Forgot password?
          </a>
          <p className="mt-6 border-t border-[rgb(var(--border))] pt-4 text-xs leading-relaxed text-[var(--muted-foreground)]">
            Scanning tickets at an event? Open the scanner link your organizer shared — no account needed.
          </p>
        </div>
      </div>
    </main>
  )
}
