import { NextResponse } from "next/server";
import { authAgent, isResponse, agentAudit } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { feedThreads, toFeedRow } from "@/lib/inbox-server";

export const runtime = "nodejs";

/** GET /api/v1/inbox[?scope=all] — agent key (read): the inbox list, needs-you first. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const scope = new URL(req.url).searchParams.get("scope") === "all" ? "all" : "needs";
  const threads = await feedThreads(scope);
  return NextResponse.json({ count: threads.length, threads: threads.map((t) => ({ thread_key: t.thread_key, ...toFeedRow(t) })) });
}

/**
 * POST /api/v1/inbox — agent key (write). Body {items:[{thread_key, summary?, next_step?}]}.
 * Agents (Leah, April, Veronica, Sakura…) write where a person stands and what has to happen next; shown on the thread.
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const body = await req.json().catch(() => null);
  const items: { thread_key?: string; phone?: string; summary?: string; next_step?: string }[] = Array.isArray(body?.items) ? body.items : body ? [body] : [];
  const db = supabaseAdmin();
  const results = [];
  for (const it of items) {
    let key = it.thread_key ?? null;
    if (!key && it.phone) { const d = it.phone.replace(/\D/g, ""); key = d.length === 10 ? `1${d}` : d; }
    if (!key) { results.push({ error: "thread_key or phone required" }); continue; }
    const patch: Record<string, unknown> = { summary_at: new Date().toISOString(), updated_at: new Date().toISOString() };
    if (it.summary != null) patch.summary = String(it.summary).slice(0, 4000);
    if (it.next_step != null) patch.next_step = String(it.next_step).slice(0, 1000);
    const { data, error } = await db.from("inbox_threads").update(patch).eq("thread_key", key).select("thread_key");
    results.push(error ? { thread_key: key, error: error.message } : { thread_key: key, updated: (data ?? []).length });
  }
  await agentAudit(agent, "inbox.summaries", "inbox_threads", null, { n: items.length });
  return NextResponse.json({ ok: true, results });
}
