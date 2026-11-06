import { NextResponse } from "next/server";
import { authAgent, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/**
 * Brook's questions for Eric go into the existing Needs-attention queue (no texts). Eric answers them on
 * Accounting → Review with Approve / Deny / change category / reply; the daily digest counts them.
 *
 * POST /api/v1/bookkeeping/questions
 *   {kind: "categorize"|"receipt"|"new_category"|"question"|"fyi", headline, detail?,
 *    bank_transaction_id?, receipt_id?, recommended_account_code?, recommended_unit_id?, recommended_vendor_name?}
 * GET  /api/v1/bookkeeping/questions?since=ISO   Eric's decisions (decision, decided_gl_account_id, make_rule, resolution)
 */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b?.kind || !b?.headline) return bad("kind and headline are required");
  const db = supabaseAdmin();
  let recommended_gl_account_id: string | null = null;
  if (b.recommended_account_code) {
    const { data } = await db.from("gl_accounts").select("id").eq("code", b.recommended_account_code).maybeSingle();
    recommended_gl_account_id = data?.id ?? null;
  }
  const { data, error } = await db.from("attention_items").insert({
    agent: agent.name, kind: b.kind, headline: b.headline, detail: b.detail ?? null, priority: b.kind === "fyi" ? "low" : "normal",
    bank_transaction_id: b.bank_transaction_id ?? null, receipt_id: b.receipt_id ?? null, recommended_gl_account_id,
    recommended_unit_id: b.recommended_unit_id ?? null, recommended_vendor_name: b.recommended_vendor_name ?? null,
    link: "/accounting/review",
  }).select("id").single();
  if (error) {
    if (error.code === "23505") return NextResponse.json({ duplicate: true, note: "Already waiting for Eric" });
    return bad(error.message);
  }
  return NextResponse.json({ id: data.id }, { status: 201 });
}

export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const since = new URL(req.url).searchParams.get("since");
  let q = supabaseAdmin().from("attention_items")
    .select("id, kind, headline, status, decision, decided_gl_account_id, make_rule, resolution, resolved_at, bank_transaction_id, receipt_id")
    .not("kind", "is", null).eq("status", "done").order("resolved_at");
  if (since) q = q.gte("resolved_at", since);
  const { data, error } = await q.limit(500);
  if (error) return bad(error.message, 500);
  return NextResponse.json({ decisions: data });
}
