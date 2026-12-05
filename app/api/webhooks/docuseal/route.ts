import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncEsignRequest } from "@/lib/docuseal";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * POST /api/webhooks/docuseal?key=<settings.docuseal_webhook_key>
 * DocuSeal sends { event_type: form.viewed | form.started | form.completed | form.declined | submission.completed, timestamp, data }.
 * For form.* events data is the submitter (data.submission_id); for submission.* events data is the submission (data.id).
 * We only trust the event as a hint: the real state is re-read from the DocuSeal API.
 */
export async function POST(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const db = supabaseAdmin();
  const { data: s } = await db.from("settings").select("docuseal_webhook_key").eq("id", 1).single();
  if (!s?.docuseal_webhook_key || key !== s.docuseal_webhook_key) return NextResponse.json({ error: "Bad key" }, { status: 400 });

  const evt = await req.json().catch(() => null);
  const type: string = evt?.event_type ?? "";
  const data = evt?.data ?? {};
  const subId = Number(type.startsWith("submission.") ? data.id : (data.submission_id ?? data.submission?.id ?? data.id));
  if (!type || !Number.isFinite(subId)) return NextResponse.json({ ok: true, ignored: "unrecognized payload" });

  const { data: r } = await db.from("esign_requests").select("id").eq("docuseal_submission_id", subId).maybeSingle();
  if (!r) return NextResponse.json({ ok: true, ignored: "unknown submission" });

  try {
    const out = await syncEsignRequest(r.id, { event: type, email: type.startsWith("form.") ? (data.email ?? null) : null });
    return NextResponse.json({ ok: true, status: out.status });
  } catch (e) {
    await db.from("esign_requests").update({ error: (e as Error).message.slice(0, 500), last_event_at: new Date().toISOString() }).eq("id", r.id);
    return NextResponse.json({ ok: false, error: "sync failed" });   // 200: DocuSeal would retry; the Refresh button recovers
  }
}
