"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";

/** Lands here from Supabase's default email links (tokens arrive in the URL fragment). */
function FinishInner() {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const sb = supabaseBrowser();
    const next = params.get("next") ?? "/";
    const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    if (hash.get("error_description")) { setError(hash.get("error_description")); return; }
    const access_token = hash.get("access_token"), refresh_token = hash.get("refresh_token");
    (async () => {
      if (access_token && refresh_token) {
        const { error } = await sb.auth.setSession({ access_token, refresh_token });
        if (error) { setError(error.message); return; }
      }
      const { data } = await sb.auth.getSession();
      if (!data.session) { setError("This link has expired or was already used. Please sign in."); return; }
      const type = hash.get("type");
      router.replace(type === "invite" ? "/portal/welcome" : type === "recovery" ? "/account/password" : next.startsWith("/") ? next : "/");
    })();
  }, [params, router]);
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="card max-w-sm text-center text-sm text-slate-600">
        {error ? <>{error} <a href="/login" className="link block mt-2">Go to sign in</a></> : "Signing you in…"}
      </div>
    </div>
  );
}

export default function Finish() {
  return <Suspense fallback={null}><FinishInner /></Suspense>;
}
