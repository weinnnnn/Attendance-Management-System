import { NextResponse, type NextRequest } from 'next/server'
import { safeNext } from '@/lib/safe-next'
import { createServerClient } from '@supabase/ssr'

/** Supabase auth callback (email confirmations, invitations, password resets). */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')
  // only same-app paths: `//evil.example` or `/\evil.example` would otherwise redirect off-site
  const next = safeNext(searchParams.get('next'))

  if (code) {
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
          },
        },
      }
    )
    const { error } = await supabase.auth.exchangeCodeForSession(code)
    if (!error) {
      // invited users land on update-password to set their own credentials
      return NextResponse.redirect(`${origin}${next === '/dashboard' && searchParams.get('type') === 'invite' ? '/update-password' : next}`)
    }
  }
  return NextResponse.redirect(`${origin}/login`)
}
