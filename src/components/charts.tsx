import { cn } from '@/lib/utils'

/* ============================================================================
 * Dependency-free data visualizations — server-renderable SVG + HTML.
 * Every chart carries its numbers as visible text as well, so nothing is
 * color- or shape-only (WCAG 1.4.1). No client JS, no hydration cost.
 * ========================================================================== */

export interface ChartSegment {
  label: string
  value: number
  color: string
}

/** Donut chart with a center total and a text legend. */
export function DonutChart({
  segments,
  total,
  centerLabel,
  size = 176,
  thickness = 22,
}: {
  segments: ChartSegment[]
  total: number
  centerLabel: string
  size?: number
  thickness?: number
}) {
  const r = (size - thickness) / 2
  const c = 2 * Math.PI * r
  const sum = segments.reduce((a, s) => a + s.value, 0)
  let offset = 0

  return (
    <div className="flex flex-wrap items-center justify-center gap-6">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`${centerLabel}: ${segments.map((s) => `${s.label} ${s.value}`).join(', ')}`}
        className="shrink-0"
      >
        {/* track */}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="rgb(var(--border) / 0.5)"
          strokeWidth={thickness}
        />
        {sum > 0 &&
          segments.map((s) => {
            const frac = s.value / sum
            const dash = frac * c
            const el = (
              <circle
                key={s.label}
                cx={size / 2}
                cy={size / 2}
                r={r}
                fill="none"
                stroke={s.color}
                strokeWidth={thickness}
                strokeDasharray={`${dash} ${c - dash}`}
                strokeDashoffset={-offset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                strokeLinecap="butt"
              />
            )
            offset += dash
            return el
          })}
        <text
          x="50%"
          y="47%"
          textAnchor="middle"
          dominantBaseline="middle"
          className="fill-[var(--foreground)] text-2xl font-semibold tabular-nums"
          style={{ fontSize: 26, fontWeight: 600 }}
        >
          {total.toLocaleString()}
        </text>
        <text
          x="50%"
          y="60%"
          textAnchor="middle"
          dominantBaseline="middle"
          className="fill-[var(--muted-foreground)]"
          style={{ fontSize: 11 }}
        >
          {centerLabel}
        </text>
      </svg>
      <ul className="min-w-[140px] space-y-2">
        {segments.map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-sm">
            <span aria-hidden className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.color }} />
            <span className="flex-1 text-[var(--muted-foreground)]">{s.label}</span>
            <span className="font-semibold tabular-nums">{s.value.toLocaleString()}</span>
            <span className="w-12 text-right text-xs tabular-nums text-[var(--muted-foreground)]">
              {sum > 0 ? Math.round((s.value / sum) * 100) : 0}%
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export interface BarItem {
  label: string
  value: number
  href?: string
}

/** Horizontal ranked bar list — each bar's value is printed as text too. */
export function BarList({ items, ariaLabel }: { items: BarItem[]; ariaLabel: string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <div role="img" aria-label={ariaLabel} className="space-y-3">
      {items.map((i) => {
        const pct = Math.max(2, Math.round((i.value / max) * 100))
        const row = (
          <div key={i.label}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium">{i.label}</span>
              <span className="shrink-0 tabular-nums text-[var(--muted-foreground)]">
                {i.value.toLocaleString()}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-[rgb(var(--border)/0.45)]">
              <div
                className="h-full rounded-full bg-[var(--primary)]"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )
        return i.href ? (
          <a key={i.label} href={i.href} className="block rounded-lg transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-[rgb(var(--ring))]">
            {row}
          </a>
        ) : (
          row
        )
      })}
      {items.length === 0 ? <p className="text-sm text-[var(--muted-foreground)]">No data yet.</p> : null}
    </div>
  )
}

export interface TrendPoint {
  /** ISO date (day precision) */
  day: string
  value: number
}

/** Area + line trend chart with day ticks. Pure SVG, no client JS. */
export function TrendChart({
  points,
  ariaLabel,
  color = '#0a84ff',
  height = 160,
  suffix = '',
}: {
  points: TrendPoint[]
  ariaLabel: string
  color?: string
  height?: number
  suffix?: string
}) {
  const W = 560
  const H = height
  const PAD_T = 14
  const PAD_B = 26
  const PAD_X = 8
  const max = Math.max(1, ...points.map((p) => p.value))
  const n = points.length

  const x = (i: number) => PAD_X + (i * (W - 2 * PAD_X)) / Math.max(1, n - 1)
  const y = (v: number) => PAD_T + (1 - v / max) * (H - PAD_T - PAD_B)

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const area = points.length
    ? `${line} L${x(n - 1).toFixed(1)},${(H - PAD_B).toFixed(1)} L${x(0).toFixed(1)},${(H - PAD_B).toFixed(1)} Z`
    : ''
  const gradId = `grad-${color.replace('#', '')}`
  const fmtDay = (day: string) =>
    new Date(day + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={ariaLabel} preserveAspectRatio="none" style={{ aspectRatio: `${W}/${H}` }}>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {/* gridlines at 50% */}
      <line x1={PAD_X} x2={W - PAD_X} y1={y(max / 2)} y2={y(max / 2)} stroke="rgb(var(--border) / 0.6)" strokeDasharray="4 4" />
      {area ? <path d={area} fill={`url(#${gradId})`} /> : null}
      {points.length > 1 ? <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" /> : null}
      {points.map((p, i) => (
        <g key={p.day}>
          <circle cx={x(i)} cy={y(p.value)} r="3" fill={color} />
          {i % Math.max(1, Math.ceil(n / 7)) === 0 || i === n - 1 ? (
            <text x={x(i)} y={H - 8} textAnchor="middle" style={{ fontSize: 10 }} className="fill-[var(--muted-foreground)]">
              {fmtDay(p.day)}
            </text>
          ) : null}
          {/* invisible taller hit area for the value tooltip via <title> */}
          <title>{`${fmtDay(p.day)}: ${p.value}${suffix}`}</title>
        </g>
      ))}
    </svg>
  )
}

/** Small inline sparkline for stat cards. */
export function Sparkline({ values, color = '#0a84ff', className }: { values: number[]; color?: string; className?: string }) {
  const W = 96
  const H = 28
  const max = Math.max(1, ...values)
  const n = values.length
  if (n < 2) return null
  const line = values
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${(i * W) / (n - 1)},${H - (v / max) * (H - 4) - 2}`)
    .join(' ')
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={cn('h-7 w-24', className)} aria-hidden focusable="false">
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
