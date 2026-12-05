import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Client for sending auth emails (sign-up confirmation, password reset).
 * Uses the "implicit" flow so the emailed link works on ANY device or browser —
 * the default PKCE flow only works in the browser that requested the email.
 */
export function supabaseMail() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
