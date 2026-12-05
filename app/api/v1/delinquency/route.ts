import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/delinquency?min=1 — every live lease with a past-due balance, with tenant contact info (for Collin). */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const min = Number(new URL(req.url).searchParams.get("min") ?? "0.01");
  const db = supabaseAdmin();
  const { data: bals, error } = await db.from("lease_balances").select("*").in("status", ["active", "eviction"]).gte("past_due", min).order("past_due", { ascending: false });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const ids = (bals ?? []).map((b) => b.lease_id);
  const { data: leases } = ids.length
    ? await db.from("leases").select("id, rent_amount, units(unit_number, properties(name)), lease_tenants(is_primary, tenants(id, first_name, last_name, phone, email, preferred_language))").in("id", ids)
    : { data: [] };
  const byId = new Map((leases ?? []).map((l) => [l.id, l]));
  return NextResponse.json({
    as_of: new Date().toISOString(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    leases: (bals ?? []).map((b) => { const l: any = byId.get(b.lease_id); return {
      ...b, rent_amount: l?.rent_amount, property: l?.units.properties.name, unit: l?.units.unit_number,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      tenants: l?.lease_tenants.map((lt: any) => ({ ...lt.tenants, is_primary: lt.is_primary })),
    }; }),
  });
}
