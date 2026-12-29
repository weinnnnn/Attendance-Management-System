import Link from 'next/link'

/** Branded global 404 — keeps users oriented with clear navigation. */
export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center p-6 text-center">
      <p className="text-[64px] font-semibold leading-none tracking-tight text-[var(--primary)]">404</p>
      <h1 className="mt-4 text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-2 max-w-md text-sm text-[var(--muted-foreground)]">
        The page you are looking for may have been moved, archived, or the link may be incorrect.
        Scanning links are event-specific — open the scanner URL your organizer shared.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Link
          href="/dashboard"
          className="inline-flex h-10 items-center rounded-xl bg-[var(--primary)] px-4 text-sm font-medium text-white shadow-sm transition hover:brightness-110"
        >
          Go to dashboard
        </Link>
        <Link
          href="/login"
          className="inline-flex h-10 items-center rounded-xl border border-[rgb(var(--border))] bg-[rgb(var(--surface)/0.9)] px-4 text-sm font-medium transition hover:bg-[rgb(var(--surface))]"
        >
          Sign in
        </Link>
      </div>
    </div>
  )
}
