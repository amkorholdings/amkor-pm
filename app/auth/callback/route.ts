import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";

/** Email confirmation, invite and magic links land here with ?code=…; exchange it for a session. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next") ?? "/";
  if (code) {
    const sb = await supabaseServer();
    const { error } = await sb.auth.exchangeCodeForSession(code);
    if (error) return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent(error.message)}`, url.origin));
  }
  // No code: Supabase's default email links put the session in the URL fragment, which only the browser can read.
  return NextResponse.redirect(new URL(`/auth/finish?next=${encodeURIComponent(next)}`, url.origin));
}
