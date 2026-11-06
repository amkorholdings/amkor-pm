import "server-only";
import { supabaseAdmin } from "./supabase/admin";

/** One normalized communication, whatever the source. */
export type CommIn = {
  provider: string; provider_id?: string | null;
  channel: "sms" | "call" | "voicemail" | "email" | "webchat" | "note" | "whatsapp" | "messenger" | "gchat";
  direction: "inbound" | "outbound" | "internal";
  agent?: string | null; occurred_at?: string | null;
  from_address?: string | null; to_address?: string | null;
  subject?: string | null; body?: string | null; transcript?: string | null; summary?: string | null;
  recording_url?: string | null; source_url?: string | null; duration_sec?: number | null;
  thread_key?: string | null; person_name?: string | null; phone?: string | null; email?: string | null;
  tenant_id?: string | null; metadata?: Record<string, unknown>;
  /** Flag it for a human: creates an attention item linked to this communication. */
  attention?: { headline: string; detail?: string | null; priority?: "low" | "normal" | "high"; link?: string | null } | null;
};

export const digits = (s?: string | null) => { const d = (s ?? "").replace(/\D/g, ""); return d.length === 10 ? `1${d}` : d || null; };

const OUR_NUMBERS = new Set((process.env.OUR_PHONE_NUMBERS ?? "17042282540,18283080044").split(",").map((n) => digits(n)).filter(Boolean) as string[]);
/** For a text or call, the other party's number (not one of our lines). */
export function counterparty(from?: string | null, to?: string | null, direction?: string) {
  const f = digits(from), t = digits(to);
  if (direction === "inbound") return f && !OUR_NUMBERS.has(f) ? f : t;
  if (direction === "outbound") return t && !OUR_NUMBERS.has(t) ? t : f;
  return [f, t].find((n) => n && !OUR_NUMBERS.has(n)) ?? f ?? t;
}

/** Upserts a communication (idempotent on provider + provider_id) and its attention item. Returns the row id. */
export async function ingest(c: CommIn): Promise<{ id: string; created: boolean; attention_id?: string }> {
  const db = supabaseAdmin();
  const row = {
    provider: c.provider, provider_id: c.provider_id ?? null, channel: c.channel, direction: c.direction, agent: c.agent ?? null,
    occurred_at: c.occurred_at ?? new Date().toISOString(), from_address: c.from_address ?? null, to_address: c.to_address ?? null,
    subject: c.subject ?? null, body: c.body ?? null, transcript: c.transcript ?? null, summary: c.summary ?? null,
    recording_url: c.recording_url ?? null, source_url: c.source_url ?? null, duration_sec: c.duration_sec ?? null,
    thread_key: c.thread_key ?? null, person_name: c.person_name ?? null, phone: c.phone ?? null, email: c.email?.toLowerCase() ?? null,
    tenant_id: c.tenant_id ?? null, metadata: c.metadata ?? {},
  };
  let id: string | undefined, created = false;
  if (row.provider_id) {
    const { data: existing } = await db.from("communications").select("id, transcript, summary, recording_url").eq("provider", row.provider).eq("provider_id", row.provider_id).maybeSingle();
    if (existing) {
      // Later events for the same call (transcript, summary) fill in what the first one lacked.
      const patch: Record<string, unknown> = {};
      for (const k of ["transcript", "summary", "recording_url", "body", "duration_sec", "agent"] as const) if (row[k] != null && row[k] !== "") patch[k] = row[k];
      if (Object.keys(patch).length) await db.from("communications").update(patch).eq("id", existing.id);
      id = existing.id;
    }
  }
  if (!id) {
    const { data, error } = await db.from("communications").insert(row).select("id").single();
    if (error) throw new Error(error.message);
    id = data.id; created = true;
  }
  let attention_id: string | undefined;
  if (c.attention?.headline) {
    const { data: comm } = await db.from("communications").select("thread_key, person_name, tenant_id").eq("id", id).single();
    const { data: open } = await db.from("attention_items").select("id").eq("status", "open").eq("thread_key", comm?.thread_key ?? "").eq("headline", c.attention.headline).maybeSingle();
    if (open) attention_id = open.id;
    else {
      const { data: a } = await db.from("attention_items").insert({
        communication_id: id, agent: c.agent ?? null, headline: c.attention.headline, detail: c.attention.detail ?? null,
        priority: c.attention.priority ?? "normal", link: c.attention.link ?? null,
        thread_key: comm?.thread_key ?? null, person_name: comm?.person_name ?? c.person_name ?? null, tenant_id: comm?.tenant_id ?? null,
      }).select("id").single();
      attention_id = a?.id;
    }
  }
  return { id: id!, created, attention_id };
}

/** Pushes pending agent updates to the Make webhook in settings (if set). Returns how many were delivered. */
export async function deliverAgentUpdates(): Promise<number> {
  const db = supabaseAdmin();
  const { data: s } = await db.from("settings").select("agent_update_webhook").eq("id", 1).single();
  const hook = s?.agent_update_webhook?.trim();
  if (!hook) return 0;
  const { data: pending } = await db.from("agent_updates").select("*").eq("status", "pending").order("created_at").limit(50);
  let n = 0;
  for (const u of pending ?? []) {
    try {
      const r = await fetch(hook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "agent_update", ...u }) });
      await db.from("agent_updates").update(r.ok ? { status: "delivered", delivered_at: new Date().toISOString(), delivery_note: `HTTP ${r.status}` } : { status: "failed", delivery_note: `HTTP ${r.status}` }).eq("id", u.id);
      if (r.ok) n++;
    } catch (e) {
      await db.from("agent_updates").update({ status: "failed", delivery_note: (e as Error).message }).eq("id", u.id);
    }
  }
  return n;
}
