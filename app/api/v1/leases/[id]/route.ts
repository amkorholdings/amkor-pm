import { NextResponse } from "next/server";
import { authAgent, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** GET /api/v1/leases/:id — lease, tenants, balance, full ledger with running balance, open charges. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const { id } = await params;
  const db = supabaseAdmin();
  const [{ data: lease }, { data: balance }, { data: ledger }, { data: open }] = await Promise.all([
    db.from("leases").select("*, units(unit_number, properties(name)), lease_tenants(is_primary, tenants(id, first_name, last_name, phone, email, preferred_language))").eq("id", id).maybeSingle(),
    db.from("lease_balances").select("*").eq("lease_id", id).maybeSingle(),
    db.from("ledger").select("entry_date, kind, category, description, debit, credit, balance").eq("lease_id", id).order("entry_date").order("created_at"),
    db.from("open_charges").select("id, category, description, due_date, amount, open_amount").eq("lease_id", id).order("due_date"),
  ]);
  if (!lease) return NextResponse.json({ error: "Lease not found" }, { status: 404 });
  return NextResponse.json({ lease, balance, ledger, open_charges: open });
}
