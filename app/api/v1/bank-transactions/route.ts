import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncAllItems } from "@/lib/plaid";

/**
 * GET  /api/v1/bank-transactions?status=new|suggested|posted|transfer|excluded&limit=200
 *      Brook's queue: everything not yet posted, newest first.
 * POST /api/v1/bank-transactions {"action":"sync"}   pull the latest from Plaid now
 */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const sp = new URL(req.url).searchParams;
  const limit = Math.min(Number(sp.get("limit") ?? 200), 1000);
  let q = supabaseAdmin()
    .from("bank_transactions")
    .select("id, posted_date, amount, description, merchant_name, plaid_category, pending, status, suggestion_reason, suggested_gl_account_id, suggested_vendor_id, suggested_property_id, bank_accounts(name, kind, owner_id)")
    .order("posted_date", { ascending: false })
    .limit(limit);
  q = sp.get("status") ? q.eq("status", sp.get("status")!) : q.in("status", ["new", "suggested"]);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ transactions: data });
}

export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  try {
    return NextResponse.json(await syncAllItems(supabaseAdmin()));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
