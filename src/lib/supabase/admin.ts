import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * Service-role client — SERVER ONLY (API routes such as the email worker and
 * webhooks that must run outside RLS). NEVER import this from a client
 * component; the service key is not part of the public bundle.
 */
let cached: SupabaseClient | null = null

export function createServiceClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY missing — server-only env var not set')
  }
  cached ??= createClient(url, key, { auth: { persistSession: false } })
  return cached
}
