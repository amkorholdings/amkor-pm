import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/review/result   {token, response_id, result}
 * The Make router reports what the agents did with Eric's answer. The item's link token is the secret.
 */
export async function POST(req: Request) {
  let b: { token?: string; response_id?: string; result?: string } = {};
  const ct = req.headers.get("content-type") ?? "";
  try {
    if (ct.includes("json")) b = await req.json();
    else { const f = await req.formData(); b = { token: String(f.get("token") ?? ""), response_id: String(f.get("response_id") ?? ""), result: String(f.get("result") ?? "") }; }
  } catch { return NextResponse.json({ error: "Bad body" }, { status: 400 }); }
  if (!b.token || !b.response_id || !b.result) return NextResponse.json({ error: "token, response_id and result are required" }, { status: 400 });
  const db = supabaseAdmin();
  const { data: item } = await db.from("review_items").select("id").eq("token", b.token).maybeSingle();
  if (!item) return NextResponse.json({ error: "Unknown token" }, { status: 404 });
  const { data, error } = await db.from("review_responses").update({ agent_result: String(b.result).slice(0, 2000), agent_result_at: new Date().toISOString() })
    .eq("id", b.response_id).eq("review_item_id", item.id).select("id").maybeSingle();
  if (error || !data) return NextResponse.json({ error: error?.message ?? "Unknown response" }, { status: 404 });
  return NextResponse.json({ ok: true });
}
