import { NextResponse } from "next/server";
import { authAgent, agentAudit, bad, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { today } from "@/lib/format";
import { addDays, CHANNELS, DEFAULT_RENEW_DAYS, renewalsDue } from "@/lib/marketing";

/** GET /api/v1/marketing?due=1 — active posts due for renewal (next_renew_on <= today). Without due=1, all active posts. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const db = supabaseAdmin();
  if (new URL(req.url).searchParams.get("due") === "1") {
    return NextResponse.json({ as_of: today(), due: await renewalsDue(db, today()) });
  }
  const { data, error } = await db.from("listing_posts")
    .select("id, unit_id, channel, external_url, posted_at, next_renew_on, renew_every_days, status").eq("status", "active").order("next_renew_on");
  if (error) return bad(error.message, 500);
  return NextResponse.json({ posts: data });
}

/**
 * POST /api/v1/marketing
 *  - { unit_id, source, metric_date, views?, leads? } upserts a listing_metrics row.
 *  - { posts: [{ unit_id, channel, external_url? }] } records manual posts (renews an existing active post on that channel).
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return bad("JSON body required");
  const db = supabaseAdmin();
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
  const cnt = (v: unknown) => (v == null ? 0 : Number.isInteger(v) && (v as number) >= 0 ? (v as number) : NaN);

  if (Array.isArray(b.posts)) {
    if (b.posts.length > 100) return bad("max 100 posts per request");
    const out = [];
    for (const p of b.posts) {
      const unit_id = str(p?.unit_id), channel = str(p?.channel);
      if (!unit_id || !channel || !(CHANNELS as readonly string[]).includes(channel)) return bad(`each post needs unit_id and channel (${CHANNELS.join(", ")})`);
      const days = DEFAULT_RENEW_DAYS[channel] ?? 7;
      const next = addDays(today(), days);
      const url = str(p.external_url);
      const { data: ex } = await db.from("listing_posts").select("id").eq("unit_id", unit_id).eq("channel", channel).eq("status", "active").limit(1).maybeSingle();
      const q = ex
        ? db.from("listing_posts").update({ posted_at: new Date().toISOString(), next_renew_on: next, ...(url ? { external_url: url } : {}) }).eq("id", ex.id).select("id, unit_id, channel, next_renew_on").single()
        : db.from("listing_posts").insert({ unit_id, channel, external_url: url, posted_by: `agent:${agent.name}`, renew_every_days: days, next_renew_on: next }).select("id, unit_id, channel, next_renew_on").single();
      const { data, error } = await q;
      if (error) return bad(error.message, 400);
      out.push(data);
    }
    await agentAudit(agent, "listing_post.record", "listing_posts", null, { count: out.length });
    return NextResponse.json({ posts: out }, { status: 201 });
  }

  const unit_id = str(b.unit_id), source = str(b.source);
  if (!unit_id || !source) return bad("unit_id and source are required");
  if (!isDate(b.metric_date)) return bad("metric_date must be YYYY-MM-DD");
  const views = cnt(b.views), leads = cnt(b.leads);
  if (Number.isNaN(views) || Number.isNaN(leads)) return bad("views and leads must be non-negative integers");
  const { data, error } = await db.from("listing_metrics")
    .upsert({ unit_id, source, metric_date: b.metric_date, views, leads }, { onConflict: "unit_id,source,metric_date" })
    .select("id, unit_id, source, metric_date, views, leads").single();
  if (error) return bad(error.message, 400);
  await agentAudit(agent, "listing_metrics.upsert", "listing_metrics", data.id, data);
  return NextResponse.json({ metric: data }, { status: 201 });
}
