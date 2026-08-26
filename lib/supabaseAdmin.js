import { createClient } from '@supabase/supabase-js'

// Service-role client — bypasses Row Level Security entirely.
// SERVER-ONLY. Never import this file from a Client Component or expose
// SUPABASE_SERVICE_ROLE_KEY with a NEXT_PUBLIC_ prefix.
//
// Used only where the server itself (not the requesting student) must be the
// trusted party — e.g. recording a Paystack-confirmed payment and the
// enrollment that follows from it, both of which students intentionally have
// no direct INSERT access to.
export const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
)