import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/tenants?q=smith | ?phone=+17045551234 | ?email=a@b.com
 *  Tenants with their current lease, unit and balance. */
export async function GET(req: Request) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const url = new URL(req.url);
  const db = supabaseAdmin();
  let q = db.from("tenants")
    .select("id, first_name, last_name, phone, alt_phone, email, preferred_language, lease_tenants(lease_id, leases(id, status, rent_amount, start_date, end_date, units(unit_number, properties(name))))")
    .limit(50);
  const phone = url.searchParams.get("phone");
  const email = url.searchParams.get("email");
  const text = url.searchParams.get("q");
  if (phone) {
    const digits = phone.replace(/\D/g, "").slice(-10);
    q = q.or(`phone.ilike.%${digits.slice(-4)}%,alt_phone.ilike.%${digits.slice(-4)}%`);
  }
  if (email) q = q.ilike("email", email);
  if (text) {
    const like = `%${text.replace(/[%,()]/g, "")}%`;
    q = q.or(`first_name.ilike.${like},last_name.ilike.${like}`);
  }
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  let rows = data ?? [];
  if (phone) {
    // Phone numbers may be stored in any format: compare digits only.
    const want = phone.replace(/\D/g, "").slice(-10);
    rows = rows.filter((t) => [t.phone, t.alt_phone].some((p) => p && p.replace(/\D/g, "").slice(-10) === want));
  }
  const leaseIds = rows.flatMap((t) => t.lease_tenants.map((lt) => lt.lease_id));
  const { data: bals } = leaseIds.length
    ? await db.from("lease_balances").select("lease_id, balance, past_due, oldest_unpaid_due, last_payment_date").in("lease_id", leaseIds)
    : { data: [] };
  const byLease = new Map((bals ?? []).map((b) => [b.lease_id, b]));
  return NextResponse.json({
    tenants: rows.map(({ lease_tenants, ...t }) => ({
      ...t,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      leases: lease_tenants.map((lt: any) => ({
        id: lt.leases.id, status: lt.leases.status, rent_amount: lt.leases.rent_amount,
        start_date: lt.leases.start_date, end_date: lt.leases.end_date,
        property: lt.leases.units.properties.name, unit: lt.leases.units.unit_number,
        ...(byLease.get(lt.lease_id) ?? {}),
      })),
    })),
  });
}
