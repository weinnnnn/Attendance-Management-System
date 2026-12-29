/** Reusable skeleton primitives — shimmer surfaces for loading states. */
export function StatSkeleton({ className }: { className?: string }) {
  return (
    <div className={`glass p-4 ${className ?? ''}`}>
      <div className="skeleton h-3 w-20" />
      <div className="skeleton mt-3 h-7 w-16" />
      <div className="skeleton mt-2 h-3 w-24" />
    </div>
  )
}

export function CardSkeleton({ className }: { className?: string }) {
  return <div className={`glass p-5 ${className ?? ''}`}>
    <div className="skeleton h-4 w-32" />
    <div className="skeleton mt-3 h-3 w-full" />
    <div className="skeleton mt-2 h-3 w-3/4" />
  </div>
}

export function RowSkeleton() {
  return (
    <div className="flex items-center gap-3 py-3">
      <div className="skeleton h-9 w-9 rounded-full" />
      <div className="flex-1 space-y-1.5">
        <div className="skeleton h-3.5 w-2/5" />
        <div className="skeleton h-3 w-1/4" />
      </div>
      <div className="skeleton h-6 w-16 rounded-full" />
    </div>
  )
}
