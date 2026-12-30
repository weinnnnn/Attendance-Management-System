import { NextResponse, type NextRequest } from 'next/server'
import { createServerClient } from '@supabase/ssr'

const PUBLIC_PATHS = ['/login', '/reset-password', '/auth', '/t/', '/d/', '/registration/']

/**
 * Session refresh + route guarding. Authorization itself is enforced by RLS
 * and server helpers; this middleware only redirects obviously unauthenticated
 * admin navigation and keeps Supabase auth tokens fresh.
 */
export async function middleware(request: NextRequest) {
  const path = request.nextUrl.pathname
  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p)) || path === '/'

  // API routes authenticate themselves with Bearer secrets or their own
  // session check — no cookie gate, no auth refresh needed here.
  if (path.startsWith('/api/')) return NextResponse.next()

  // Public pages don't need the session; skipping the auth round trip here
  // saves a network call to Supabase on every public request. Page-level
  // code refreshes sessions where it actually needs them.
  if (isPublic) return NextResponse.next()

  let response = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          response = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user && !path.startsWith('/scanner/')) {
    // scanner pages authenticate themselves against the event; admins redirect
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    url.searchParams.set('next', path)
    return NextResponse.redirect(url)
  }

  return response
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|icons|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
}
