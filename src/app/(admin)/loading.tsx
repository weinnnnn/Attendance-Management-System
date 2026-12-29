import { CardSkeleton, StatSkeleton } from '@/components/skeletons'

/**
 * Route-level loading skeleton for the admin shell — mirrors the dashboard
 * layout (header, stat row, cards) so navigation feels instant instead of
 * flashing white.
 */
export default function AdminLoading() {
  return (
    <div className="animate-pulse">
      <div className="mb-6 space-y-2">
        <div className="skeleton h-8 w-64" />
        <div className="skeleton h-4 w-96 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <StatSkeleton key={i} />
        ))}
      </div>
      <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <CardSkeleton key={i} className="h-28" />
        ))}
      </div>
    </div>
  )
}
