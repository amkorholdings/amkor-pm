import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ingest, counterparty, digits } from "@/lib/comms";

export const runtime = "nodejs";

/**
 * POST /api/webhooks/quo?key=<quo_webhook_key> — Quo (OpenPhone) webhooks: message.received, message.delivered,
 * call.completed, call.recording.completed, call.summary.completed, call.transcript.completed.
 * Payload shape: { type, data: { object: {...} } }. Fields are read defensively; anything unexpected lands in metadata.
 */
export async function POST(req: Request) {
  const key = new URL(req.url).searchParams.get("key") ?? "";
  const { data: s } = await supabaseAdmin().from("settings").select("quo_webhook_key").eq("id", 1).single();
  if (!s?.quo_webhook_key || key !== s.quo_webhook_key) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const evt = await req.json().catch(() => null);
  const type: string = evt?.type ?? "";
  const o = evt?.data?.object ?? evt?.data ?? evt ?? {};
  const toArr = (x: unknown) => Array.isArray(x) ? x.map(String) : x ? [String(x)] : [];
  const from = o.from ?? o.phoneNumber ?? null, to = toArr(o.to)[0] ?? o.participants?.find?.((p: string) => p !== from) ?? null;
  const direction: "inbound" | "outbound" = (o.direction ?? "").toString().startsWith("in") ? "inbound" : "outbound";
  const other = counterparty(from, to, direction);
  const agentName = o.user?.name ?? o.userName ?? null;
  try {
    if (type.startsWith("message.")) {
      const r = await ingest({ provider: "quo", provider_id: String(o.id ?? ""), channel: "sms", direction, agent: agentName,
        occurred_at: o.createdAt ?? o.created_at ?? null, from_address: from, to_address: to, body: o.text ?? o.body ?? "",
        phone: other, metadata: { type, status: o.status, media: o.media ?? null } });
      return NextResponse.json({ ok: true, ...r });
    }
    if (type.startsWith("call.")) {
      const callId = String(o.callId ?? o.id ?? "");
      const transcript = Array.isArray(o.dialogue) ? o.dialogue.map((d: { identifier?: string; content?: string }) => `${d.identifier ?? ""}: ${d.content ?? ""}`).join("\n") : (o.transcript ?? null);
      const summary = Array.isArray(o.summary) ? o.summary.join("\n") : (o.summary ?? null);
      const r = await ingest({ provider: "quo", provider_id: callId, channel: o.voicemail ? "voicemail" : "call", direction, agent: agentName,
        occurred_at: o.createdAt ?? o.created_at ?? null, from_address: from, to_address: to, transcript, summary,
        recording_url: o.url ?? o.recordingUrl ?? o.media?.[0]?.url ?? null, duration_sec: o.duration ?? null, phone: other,
        metadata: { type, status: o.status, answeredAt: o.answeredAt ?? null, completedAt: o.completedAt ?? null, nextSteps: o.nextSteps ?? null } });
      return NextResponse.json({ ok: true, ...r });
    }
    return NextResponse.json({ ok: true, ignored: type });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message, phone: digits(other) }, { status: 500 });
  }
}
