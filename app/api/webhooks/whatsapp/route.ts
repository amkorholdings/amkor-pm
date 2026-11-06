import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { ingest, digits } from "@/lib/comms";
import { downloadMedia, validSignature, whatsappConfig } from "@/lib/whatsapp";

export const runtime = "nodejs";

/** GET: Meta's one-time webhook verification (hub.challenge). */
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const cfg = await whatsappConfig();
  if (u.get("hub.mode") === "subscribe" && cfg?.verifyToken && u.get("hub.verify_token") === cfg.verifyToken) {
    return new NextResponse(u.get("hub.challenge") ?? "", { status: 200 });
  }
  return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

type WaMsg = {
  id: string; from: string; timestamp: string; type: string;
  text?: { body: string };
  image?: { id: string; caption?: string; mime_type?: string };
  document?: { id: string; caption?: string; filename?: string; mime_type?: string };
};

/**
 * POST: incoming WhatsApp messages. Every message lands in the Communications timeline (channel whatsapp).
 * Photos and PDFs are saved to the receipts bucket as an unmatched receipt from that contractor; Brook reads,
 * categorizes and matches it to the bank or card charge, and only asks Eric when she can't.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const cfg = await whatsappConfig();
  if (!cfg || !validSignature(raw, req.headers.get("x-hub-signature-256"), cfg.appSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const evt = JSON.parse(raw || "{}");
  const db = supabaseAdmin();
  for (const entry of evt.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const names = new Map<string, string>((v.contacts ?? []).map((c: { wa_id: string; profile?: { name?: string } }) => [c.wa_id, c.profile?.name ?? ""]));
      for (const m of (v.messages ?? []) as WaMsg[]) {
        const phone = digits(m.from);
        const { data: vendor } = await db.from("vendors").select("id, name").or(`whatsapp.eq.${phone},phone.ilike.%${(phone ?? "").slice(-10)}%`).limit(1).maybeSingle();
        const person = vendor?.name ?? names.get(m.from) ?? phone;
        const media = m.image ?? m.document;
        const caption = m.text?.body ?? media?.caption ?? "";
        const comm = await ingest({
          provider: "whatsapp", provider_id: m.id, channel: "whatsapp", direction: "inbound", agent: "Brook",
          occurred_at: new Date(Number(m.timestamp) * 1000).toISOString(), from_address: m.from, body: caption || (media ? `[${m.type}]` : ""),
          phone, person_name: person, metadata: { type: m.type, vendor_id: vendor?.id ?? null },
        });
        if (!media || !comm.created) continue;
        try {
          const { bytes, mime } = await downloadMedia(media.id, cfg.token);
          const ext = mime.includes("pdf") ? "pdf" : mime.split("/")[1]?.split(";")[0] ?? "bin";
          const path = `${new Date().getFullYear()}/whatsapp-${m.id}.${ext}`;
          const up = await db.storage.from("receipts").upload(path, bytes, { contentType: mime, upsert: true });
          if (up.error) throw new Error(up.error.message);
          const { data: receipt } = await db.from("receipts").insert({
            source: "whatsapp", communication_id: comm.id, sender: person, vendor_id: vendor?.id ?? null,
            vendor_name: vendor?.name ?? null, notes: caption || null, file_path: path,
          }).select("id").single();
          // Brook picks unmatched receipts up from GET /api/v1/receipts and only asks Eric if she can't place it.
          void receipt;
        } catch (e) {
          await db.from("attention_items").insert({
            communication_id: comm.id, agent: "Brook", kind: "question", headline: `Couldn't save a WhatsApp file from ${person}`,
            detail: (e as Error).message, thread_key: phone, person_name: person,
          });
        }
      }
    }
  }
  return NextResponse.json({ ok: true });
}
