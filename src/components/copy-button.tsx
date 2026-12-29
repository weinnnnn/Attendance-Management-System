'use client'

import { useState } from 'react'
import { Check, Copy } from 'lucide-react'

/** Copy-to-clipboard with clear confirmation — used for scanner URLs and links. */
export function CopyButton({
  value,
  label = 'Copy',
  className,
}: {
  value: string
  label?: string
  className?: string
}) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // clipboard API unavailable (insecure context) — fall back to a
      // legacy hidden textarea + execCommand so copy still works
      const ta = document.createElement('textarea')
      ta.value = value
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      try {
        document.execCommand('copy')
      } finally {
        ta.remove()
      }
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? 'Copied' : `${label}: ${value}`}
      className={
        'inline-flex h-8 items-center gap-1.5 rounded-lg border border-[rgb(var(--border))] px-2.5 text-xs font-medium transition hover:bg-[rgb(var(--surface))] ' +
        (copied ? 'text-[var(--success)]' : 'text-[var(--muted-foreground)]') +
        (className ? ' ' + className : '')
      }
    >
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
      {copied ? 'Copied' : label}
    </button>
  )
}
