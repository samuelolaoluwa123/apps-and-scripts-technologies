import { createClient } from '@supabase/supabase-js'

// Service-role client — bypasses Row Level Security entirely.
// SERVER-ONLY. Never import this file from a Client Component or expose
// SUPABASE_SERVICE_ROLE_KEY with a NEXT_PUBLIC_ prefix.
//
// Used only where the server itself (not the requesting student) must be the
// trusted party — e.g. recording a Paystack-confirmed payment and the
// enrollment that follows from it, both of which students intentionally have
// no direct INSERT access to.
//
// Lazily instantiated rather than created at module load: Next.js's build step
// imports route handler modules to collect page data, which runs top-level code
// even though no request is being served. A createClient() call at the top level
// throws immediately if SUPABASE_SERVICE_ROLE_KEY isn't set in that build's
// environment (e.g. Preview, if only Production has the var configured on
// Vercel) — and that failure kills the *entire* build, not just this route.
// Deferring creation to first actual use means a missing key only breaks the
// specific request that needs it, at runtime, with a normal error response.
let _client = null

export function getSupabaseAdmin() {
  if (!_client) {
    _client = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.SUPABASE_SERVICE_ROLE_KEY,
      { auth: { autoRefreshToken: false, persistSession: false } }
    )
  }
  return _client
}
