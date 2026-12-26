'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'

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
      setError(error?.message ?? 'Login failed')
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
    router.replace(next && next.startsWith('/') ? next : '/dashboard')
    router.refresh()
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="glass w-full max-w-sm p-8">
        <h1 className="text-xl font-semibold tracking-tight">QRTAMS</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">Sign in to the ticketing & attendance platform.</p>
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
      </div>
    </main>
  )
}
