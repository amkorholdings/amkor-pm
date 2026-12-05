import { NextResponse } from "next/server";
import { agentAudit, authAgent, isResponse } from "@/lib/api";
import { matchDepositReceipts, processPendingReceipts } from "@/lib/deposit-receipts";

/** POST /api/v1/receipts/match: reads any receipts still waiting, then checks posted receipts against the bank feed. */
export async function POST(req: Request) {
  const agent = await authAgent(req, "write");
  if (isResponse(agent)) return agent;
  try {
    const read = await processPendingReceipts();
    const match = await matchDepositReceipts();
    await agentAudit(agent, "receipt.match", "deposit_receipts", null, { read, match });
    return NextResponse.json({ read, match });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "failed" }, { status: 500 });
  }
}
