import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { syncAllItems } from "@/lib/plaid";
import { matchDepositReceipts } from "@/lib/deposit-receipts";

/**
 * Plaid calls this when new transactions are ready. It is only a "sync now" signal: the payload is never trusted for data,
 * and only an item we already know is synced. (Plaid's webhook signature check is not implemented.)
 */
export async function POST(req: Request) {
  const b = await req.json().catch(() => ({}));
  if (b?.webhook_type === "TRANSACTIONS" && b?.webhook_code === "SYNC_UPDATES_AVAILABLE" && typeof b.item_id === "string") {
    const { data: known } = await supabaseAdmin().from("plaid_items").select("id").eq("plaid_item_id", b.item_id).maybeSingle();
    if (known) {
      try { await syncAllItems(b.item_id); await matchDepositReceipts(); } catch { /* the daily run catches up */ }
    }
  }
  return NextResponse.json({ ok: true });
}
