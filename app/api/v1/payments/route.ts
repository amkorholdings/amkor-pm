import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isAmount, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

const METHODS = ["ach", "card", "cash", "money_order", "check", "cashapp", "zelle", "voucher", "other"];

/** POST /api/v1/payments {lease_id, amount, method, payment_date?, reference?, tenant_id?, notes?}
 *  Applied automatically to the oldest open charges. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b?.lease_id) return bad("lease_id is required");
  if (!isAmount(b.amount)) return bad("amount must be a positive number with at most 2 decimals");
  if (b.method && !METHODS.includes(b.method)) return bad(`method must be one of ${METHODS.join(", ")}`);
  if (b.payment_date && !isDate(b.payment_date)) return bad("payment_date must be YYYY-MM-DD");
  const row = {
    lease_id: b.lease_id, amount: b.amount, method: b.method ?? "other", reference: b.reference ?? null,
    tenant_id: b.tenant_id ?? null, notes: b.notes ?? null, source: `agent:${agent.name}`,
    ...(b.payment_date ? { payment_date: b.payment_date } : {}),
  };
  const db = supabaseAdmin();
  const { data, error } = await db.from("payments").insert(row).select("*").single();
  if (error) return bad(error.message);
  await agentAudit(agent, "payment.create", "payments", data.id, row);
  const { data: balance } = await db.from("lease_balances").select("balance, past_due").eq("lease_id", b.lease_id).single();
  return NextResponse.json({ payment: data, balance }, { status: 201 });
}
