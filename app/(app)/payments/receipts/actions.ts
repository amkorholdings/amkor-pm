"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { postReceiptPayment, processDepositReceipt, rejectReceipt } from "@/lib/deposit-receipts";
import { today } from "@/lib/format";

const METHODS = ["cash", "money_order", "check"] as const;
type Method = (typeof METHODS)[number];

async function ctx() {
  const me = await requireStaff();
  return { actor: me.user.email ?? me.user.id };
}
const back = (id: string, k: "error" | "message", m: string): never => redirect(`/payments/receipts/${id}?${k}=${encodeURIComponent(m)}`);
const done = (id: string) => { revalidatePath(`/payments/receipts/${id}`); revalidatePath("/payments/receipts"); };

/** Override: post exactly what the reader saw. */
export async function postReceiptAsRead(f: FormData) {
  const { actor } = await ctx();
  const id = String(f.get("id") ?? "");
  const { data: r } = await supabaseAdmin().from("deposit_receipts").select("extracted_amount, extracted_date, claimed_date, extracted").eq("id", id).single();
  if (!r || r.extracted_amount == null) back(id, "error", "The reader found no amount. Use “Post with corrected amount” instead.");
  const type = (r!.extracted as { type?: string } | null)?.type;
  try {
    await postReceiptPayment(id, { amount: Number(r!.extracted_amount), date: r!.extracted_date ?? r!.claimed_date ?? today(), method: type === "money_order" ? "money_order" : type === "check" || type === "cashiers_check" ? "check" : "cash", actor, auto: false });
  } catch (e) { back(id, "error", (e as Error).message); }
  done(id);
  back(id, "message", "Payment posted. It will be confirmed against the bank feed.");
}

/** Override: post with an amount / date / method the staff member typed. */
export async function postReceiptCorrected(f: FormData) {
  const { actor } = await ctx();
  const id = String(f.get("id") ?? "");
  const raw = String(f.get("amount") ?? "").replace(/[$,\s]/g, "");
  const dt = String(f.get("payment_date") ?? "");
  const method = String(f.get("method") ?? "cash") as Method;
  if (!/^\d+(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0 || Number(raw) > 100_000) back(id, "error", "Enter the amount on the receipt.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dt) || dt > today()) back(id, "error", "Enter the deposit date (not in the future).");
  if (!METHODS.includes(method)) back(id, "error", "Pick cash, money order or check.");
  try { await postReceiptPayment(id, { amount: Number(raw), date: dt, method, actor, auto: false }); }
  catch (e) { back(id, "error", (e as Error).message); }
  done(id);
  back(id, "message", "Payment posted with your corrections. It will be confirmed against the bank feed.");
}

export async function rejectReceiptAction(f: FormData) {
  const { actor } = await ctx();
  const id = String(f.get("id") ?? "");
  const reason = String(f.get("reason") ?? "").trim();
  if (!reason) back(id, "error", "Say why the receipt is rejected.");
  try { await rejectReceipt(id, reason.slice(0, 500), actor); } catch (e) { back(id, "error", (e as Error).message); }
  done(id);
  back(id, "message", "Receipt rejected and a note added to the tenant's timeline.");
}

export async function rereadReceipt(f: FormData) {
  await ctx();
  const id = String(f.get("id") ?? "");
  let msg: string;
  try { const r = await processDepositReceipt(id, { force: true }); msg = `Read again: ${r.status.replaceAll("_", " ")}.`; }
  catch (e) { back(id, "error", (e as Error).message); }
  done(id);
  back(id, "message", msg!);
}
