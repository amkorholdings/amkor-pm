import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/units?status=vacant — units with property info (for Leah's availability answers). */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const status = new URL(req.url).searchParams.get("status");
  let q = supabaseAdmin().from("units")
    .select("id, unit_number, address_line1, beds, baths, sqft, year_built, market_rent, deposit, status, for_sale_price, lot_rent, description, accessibility, properties(name, address_line1, city, state, zip, description)")
    .order("unit_number");
  if (status) q = q.eq("status", status);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Bank account numbers for Western Union / bank-transfer payments, so an agent can text a tenant their numbers.
  const { data: nums } = await supabaseAdmin().from("unit_bank_numbers").select("unit_id, kind, routing_number, account_number");
  const byUnit = new Map<string, Record<string, { routing_number: string; account_number: string }>>();
  for (const n of nums ?? []) {
    const m = byUnit.get(n.unit_id) ?? {};
    m[n.kind] = { routing_number: n.routing_number, account_number: n.account_number };
    byUnit.set(n.unit_id, m);
  }
  return NextResponse.json({ units: (data ?? []).map((u) => (byUnit.has(u.id) ? { ...u, bank_numbers: byUnit.get(u.id) } : u)) });
}
