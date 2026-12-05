import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

type GEvent = { id: string; iCalUID?: string; summary?: string; description?: string; location?: string; status?: string; htmlLink?: string;
  start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string } };

/**
 * POST /api/v1/calendar-events — Bearer API key (write).
 * Body: { source: "google:evictions", window_start: ISO, events: [Google Calendar event objects] }
 * Upserts every event; removes rows of that source starting on/after window_start that are not in the payload (deleted or cancelled upstream).
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  const source: string = b?.source ?? "";
  const events: GEvent[] = Array.isArray(b?.events) ? b.events : Array.isArray(b?.events?.items) ? b.events.items : [];
  if (!source) return NextResponse.json({ error: "source required" }, { status: 400 });
  const rows = events.filter((e) => e?.id && (e.start?.date || e.start?.dateTime) && e.status !== "cancelled").map((e) => ({
    source, external_id: e.id, ical_uid: e.iCalUID ?? null, title: e.summary ?? "(no title)", description: e.description ?? null, location: e.location ?? null,
    starts_at: e.start!.dateTime ?? `${e.start!.date}T12:00:00-04:00`, ends_at: e.end?.dateTime ?? (e.end?.date ? `${e.end.date}T12:00:00-04:00` : null),
    all_day: !e.start!.dateTime, status: e.status ?? "confirmed", html_link: e.htmlLink ?? null, updated_at: new Date().toISOString(),
  }));
  const db = supabaseAdmin();
  let upserted = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const { error } = await db.from("calendar_events").upsert(rows.slice(i, i + 100), { onConflict: "source,external_id" });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    upserted += Math.min(100, rows.length - i);
  }
  let removed = 0;
  if (b?.window_start) {
    const keep = new Set(rows.map((r) => r.external_id));
    const { data: existing } = await db.from("calendar_events").select("id, external_id").eq("source", source).gte("starts_at", b.window_start);
    const gone = (existing ?? []).filter((x) => !keep.has(x.external_id)).map((x) => x.id);
    if (gone.length) { await db.from("calendar_events").delete().in("id", gone); removed = gone.length; }
  }
  return NextResponse.json({ ok: true, upserted, removed });
}
