'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

/* ============================================================================
 * Toast system — professional mutation feedback.
 *
 * Usage:
 *   const toast = useToast()
 *   toast.success('Tickets generated', '42 tickets were created.')
 *   toast.error('Save failed', 'Please try again.')
 *
 * Accessibility: success/info use role="status" (polite), errors use
 * role="alert" (assertive). Dismissible via button or Escape. Pauses
 * auto-dismiss on hover/focus so users never lose an error mid-read.
 * ========================================================================== */

export type ToastTone = 'success' | 'error' | 'info'

export interface ToastItem {
  id: number
  tone: ToastTone
  title: string
  description?: string
}

export interface ToastOptions {
  title: string
  description?: string
}

interface ToastContextValue {
  success: (title: string, description?: string) => void
  error: (title: string, description?: string) => void
  info: (title: string, description?: string) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) return { success: () => {}, error: () => {}, info: () => {} }
  return ctx
}

const TONE_MS: Record<ToastTone, number> = {
  success: 4500,
  info: 4500,
  error: 8000,
}

function ToastIcon({ tone }: { tone: ToastTone }) {
  if (tone === 'success') return <CheckCircle2 className="h-5 w-5 shrink-0 text-[var(--success)]" aria-hidden />
  if (tone === 'error') return <XCircle className="h-5 w-5 shrink-0 text-[var(--danger)]" aria-hidden />
  return <Info className="h-5 w-5 shrink-0 text-[var(--primary)]" aria-hidden />
}

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const idRef = useRef(0)

  const dismiss = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id))
  }, [])

  const clearAll = useCallback(() => setToasts([]), [])

  const push = useCallback(
    (tone: ToastTone, title: string, description?: string) => {
      const id = ++idRef.current
      setToasts((t) => [...t.slice(-4), { id, tone, title, description }])
    },
    []
  )

  const value = useMemo<ToastContextValue>(
    () => ({
      success: (title, description) => push('success', title, description),
      error: (title, description) => push('error', title, description),
      info: (title, description) => push('info', title, description),
    }),
    [push]
  )

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport toasts={toasts} dismiss={dismiss} clearAll={clearAll} />
    </ToastContext.Provider>
  )
}

function ToastViewport({ toasts, dismiss, clearAll }: { toasts: ToastItem[]; dismiss: (id: number) => void; clearAll: () => void }) {
  // Escape clears all toasts — errors are never stuck on screen.
  useEffect(() => {
    if (!toasts.length) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') clearAll()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [toasts.length, clearAll])

  if (!toasts.length) return null

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[70] flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:items-end"
    >
      {toasts.map((t) => (
        <ToastCard key={t.id} toast={t} dismiss={dismiss} />
      ))}
    </div>
  )
}

function ToastCard({ toast, dismiss }: { toast: ToastItem; dismiss: (id: number) => void }) {
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    if (paused) return
    const timer = setTimeout(() => dismiss(toast.id), TONE_MS[toast.tone])
    return () => clearTimeout(timer)
  }, [paused, toast.id, toast.tone, dismiss])

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className={cn(
        'toast-enter pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl p-4',
        'border border-[rgb(var(--border))] bg-[rgb(var(--surface))] shadow-lg',
        'animate-in-subtle'
      )}
    >
      <ToastIcon tone={toast.tone} />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold leading-snug">{toast.title}</p>
        {toast.description ? (
          <p className="mt-0.5 text-sm leading-snug text-[var(--muted-foreground)]">{toast.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => dismiss(toast.id)}
        aria-label="Dismiss notification"
        className="rounded-lg p-1 text-[var(--muted-foreground)] transition hover:bg-[rgb(var(--surface)/0.7)] hover:text-[var(--foreground)]"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  )
}
