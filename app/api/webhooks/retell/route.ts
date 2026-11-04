import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ingest, counterparty } from "@/lib/comms";

export const runtime = "nodejs";

/** POST /api/webhooks/retell?key=<retell_webhook_key> — Retell events call_started / call_ended / call_analyzed. */
export async function POST(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const { data: s } = await supabaseAdmin().from("settings").select("retell_webhook_key").eq("id", 1).single();
  if (!s?.retell_webhook_key || key !== s.retell_webhook_key) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const evt = await req.json().catch(() => null);
  const type: string = evt?.event ?? "";
  const c = evt?.call ?? {};
  if (!c.call_id) return NextResponse.json({ error: "No call" }, { status: 400 });
  if (type === "call_started") return NextResponse.json({ ok: true, ignored: type });
  const direction: "inbound" | "outbound" = c.direction === "outbound" ? "outbound" : "inbound";
  const other = counterparty(c.from_number, c.to_number, direction);
  const analysis = c.call_analysis ?? {};
  const started = c.start_timestamp ? new Date(c.start_timestamp).toISOString() : null;
  const duration = c.start_timestamp && c.end_timestamp ? Math.round((c.end_timestamp - c.start_timestamp) / 1000) : null;
  const custom = analysis.custom_analysis_data ?? {};
  const needsHuman = custom.needs_human_review === true || custom.needs_human === true || /needs (you|human|eric)/i.test(String(custom.review_reason ?? ""));
  const r = await ingest({ provider: "retell", provider_id: c.call_id, channel: c.call_type === "web_call" ? "webchat" : "call", direction,
    agent: c.metadata?.agent_name ?? c.agent_name ?? "Leah", occurred_at: started, from_address: c.from_number ?? null, to_address: c.to_number ?? null,
    transcript: c.transcript ?? null, summary: analysis.call_summary ?? null, recording_url: c.recording_url ?? null, duration_sec: duration,
    phone: other, metadata: { type, agent_id: c.agent_id, disconnection_reason: c.disconnection_reason, user_sentiment: analysis.user_sentiment, call_successful: analysis.call_successful, custom },
    attention: needsHuman ? { headline: String(custom.review_reason ?? "Call needs review"), detail: analysis.call_summary ?? null, priority: "normal" } : null });
  return NextResponse.json({ ok: true, ...r });
}
