import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const STAGES = ["none", "reminder_sent", "contacted", "promise_to_pay", "payment_plan", "notice_served", "filed", "writ"];

/** GET /api/v1/collections — every past-due live lease with contact info, stage, notes (for Collin). */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const { data, error } = await supabaseAdmin().from("collections").select("*").order("past_due", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ as_of: new Date().toISOString(), count: data?.length ?? 0, collections: data });
}

/** POST /api/v1/collections {lease_id, stage?, note?, promise_date?} — log a collections touch / update the stage. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b?.lease_id) return bad("lease_id is required");
  if (b.stage && !STAGES.includes(b.stage)) return bad(`stage must be one of ${STAGES.join(", ")}`);
  if (b.promise_date && !isDate(b.promise_date)) return bad("promise_date must be YYYY-MM-DD");
  const db = supabaseAdmin();
  const patch: Record<string, unknown> = { last_contact_at: new Date().toISOString() };
  if (b.stage) patch.collection_stage = b.stage;
  if (b.note !== undefined) patch.collection_note = b.note;
  if (b.promise_date !== undefined) patch.promise_date = b.promise_date;
  const { error } = await db.from("leases").update(patch).eq("id", b.lease_id);
  if (error) return bad(error.message);
  await db.from("collection_log").insert({ lease_id: b.lease_id, actor: `agent:${agent.name}`, stage: b.stage ?? null, note: b.note ?? null });
  await agentAudit(agent, "collection.update", "leases", b.lease_id, patch);
  return NextResponse.json({ ok: true });
}
