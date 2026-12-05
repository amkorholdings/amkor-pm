import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isAmount, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** POST /api/v1/charges {lease_id, category, description, amount, due_date}
 *  e.g. Collin adding court filing fees: category "COURT_FEE". */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b?.lease_id || !b?.description || !b?.category) return bad("lease_id, category and description are required");
  if (!isAmount(b.amount)) return bad("amount must be a positive number with at most 2 decimals");
  if (!isDate(b.due_date)) return bad("due_date must be YYYY-MM-DD");
  const row = { lease_id: b.lease_id, category: b.category, description: b.description, amount: b.amount, due_date: b.due_date, source: `agent:${agent.name}` };
  const { data, error } = await supabaseAdmin().from("charges").insert(row).select("*").single();
  if (error) return bad(error.message);
  await agentAudit(agent, "charge.create", "charges", data.id, row);
  return NextResponse.json({ charge: data }, { status: 201 });
}
