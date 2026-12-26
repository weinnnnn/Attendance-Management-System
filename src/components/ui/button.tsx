'use client'

import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost'
type Size = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
}

const variants: Record<Variant, string> = {
  primary: 'bg-[var(--primary)] text-white hover:brightness-110 shadow-sm',
  secondary:
    'bg-[rgb(var(--surface)/0.9)] text-[var(--foreground)] border border-[rgb(var(--border))] hover:bg-[rgb(var(--surface))]',
  danger: 'bg-[var(--danger)] text-white hover:brightness-110',
  ghost: 'text-[var(--foreground)] hover:bg-[rgb(var(--surface)/0.6)]',
}

const sizes: Record<Size, string> = {
  sm: 'h-8 px-3 text-sm',
  md: 'h-10 px-4 text-sm',
  lg: 'h-11 px-6 text-base',
}

/** 44px+ touch targets on small screens (WCAG 2.2 AA target size). */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = 'primary', size = 'md', type = 'button', ...props },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition',
        'disabled:opacity-50 disabled:pointer-events-none',
        'min-h-[44px] sm:min-h-0',
        sizes[size],
        variants[variant],
        className
      )}
      {...props}
    />
  )
})
