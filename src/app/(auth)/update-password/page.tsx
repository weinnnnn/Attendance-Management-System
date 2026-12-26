'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Field } from '@/components/ui/primitives'
import { Input } from '@/components/ui/form'

/** Set password after invitation or reset (mandatory first-credential change). */
export default function UpdatePasswordPage() {
  const router = useRouter()
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < 10) return setError('Password must be at least 10 characters')
    if (password !== confirm) return setError('Passwords do not match')
    const supabase = createClient()
    const { error } = await supabase.auth.updateUser({ password })
    if (error) return setError(error.message)
    await supabase.auth.refreshSession()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (user) await supabase.from('profiles').update({ must_change_password: false }).eq('id', user.id)
    setDone(true)
    setTimeout(() => router.replace('/dashboard'), 800)
  }

  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="glass w-full max-w-sm p-8">
        <h1 className="text-xl font-semibold tracking-tight">Set your password</h1>
        <p className="mt-1 text-sm text-[var(--muted-foreground)]">Choose a new password for your account.</p>
        <form onSubmit={onSubmit} className="mt-6 space-y-4">
          <Field label="New password" htmlFor="pw">
            <Input id="pw" type="password" required minLength={10} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <Field label="Confirm password" htmlFor="pw2">
            <Input id="pw2" type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </Field>
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">
              {error}
            </p>
          ) : null}
          <Button type="submit" className="w-full" disabled={done}>
            {done ? 'Saved — redirecting…' : 'Save password'}
          </Button>
        </form>
      </div>
    </main>
  )
}
