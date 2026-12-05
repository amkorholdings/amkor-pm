import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isAmount, isDate, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";

/** POST /api/v1/credits {lease_id, category, description, amount, credit_date} — e.g. handyman program credit. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const b = await req.json().catch(() => null);
  if (!b?.lease_id || !b?.description) return bad("lease_id and description are required");
  if (!isAmount(b.amount)) return bad("amount must be a positive number with at most 2 decimals");
  if (b.credit_date && !isDate(b.credit_date)) return bad("credit_date must be YYYY-MM-DD");
  const row = { lease_id: b.lease_id, category: b.category ?? "RENT", description: b.description, amount: b.amount, ...(b.credit_date ? { credit_date: b.credit_date } : {}), source: `agent:${agent.name}` };
  const { data, error } = await supabaseAdmin().from("credits").insert(row).select("*").single();
  if (error) return bad(error.message);
  await agentAudit(agent, "credit.create", "credits", data.id, row);
  return NextResponse.json({ credit: data }, { status: 201 });
}
