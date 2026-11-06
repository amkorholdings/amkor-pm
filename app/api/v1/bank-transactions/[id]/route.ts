import { NextResponse } from "next/server";
import { agentAudit, authAgent, bad, isResponse } from "@/lib/api";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { matchReceipts, postBankTransaction } from "@/lib/bank-posting";

// GET  /api/v1/bank-transactions/:id   the transaction and receipts that match it (amount, ±5 days)
// POST /api/v1/bank-transactions/:id
//   {"action":"post", account_code | gl_account_id, property_id?, unit_id?, lease_id?, vendor_id?, receipt_id?, memo?}
//   {"action":"exclude", reason}    personal or duplicate; never reaches the books
//   {"action":"transfer"}           the other side of a transfer already posted from the other account
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const agent = await authAgent(req, "read");
  if (isResponse(agent)) return agent;
  const { id } = await params;
  const db = supabaseAdmin();
  const { data, error } = await db.from("bank_transactions").select("*").eq("id", id).single();
  if (error) return bad(error.message, 404);
  return NextResponse.json({ transaction: data, receipt_matches: await matchReceipts(db, id) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  const { id } = await params;
  const b = await req.json().catch(() => null);
  if (!b) return bad("Body must be JSON");
  const db = supabaseAdmin();
  try {
    if (b.action === "exclude" || b.action === "transfer") {
      const { error } = await db.from("bank_transactions")
        .update({ status: b.action === "exclude" ? "excluded" : "transfer", suggestion_reason: b.reason ?? null })
        .eq("id", id).is("journal_entry_id", null);
      if (error) throw new Error(error.message);
      await agentAudit(agent, `bank_tx.${b.action}`, "bank_transactions", id, b);
      return NextResponse.json({ ok: true });
    }
    const journal_entry_id = await postBankTransaction(db, { ...b, bank_transaction_id: id, posted_by: `agent:${agent.name}` });
    await agentAudit(agent, "bank_tx.post", "bank_transactions", id, b);
    return NextResponse.json({ journal_entry_id }, { status: 201 });
  } catch (e) {
    return bad((e as Error).message);
  }
}
