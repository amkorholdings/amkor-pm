import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/agent-updates?status=pending&agent=Leah — instructions Eric wrote for the agents (Make pulls these). */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const u = new URL(req.url);
  let q = supabaseAdmin().from("agent_updates").select("*").order("created_at").limit(200);
  q = q.eq("status", u.searchParams.get("status") ?? "pending");
  const a = u.searchParams.get("agent");
  if (a) q = q.in("agent", ["all", a]);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ updates: data });
}

/** POST /api/v1/agent-updates — {ids:[...], status:"delivered"|"failed", note?} marks them handled. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!Array.isArray(b?.ids) || !["delivered", "failed"].includes(b?.status)) return NextResponse.json({ error: "ids[] and status required" }, { status: 400 });
  const { error } = await supabaseAdmin().from("agent_updates").update({ status: b.status, delivered_at: b.status === "delivered" ? new Date().toISOString() : null, delivery_note: b.note ?? `by ${agent.name}` }).in("id", b.ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
