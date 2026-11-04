import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { fromCents } from "@/lib/fees";

export default async function PayDone({ searchParams }: { searchParams: Promise<{ co?: string }> }) {
  const { co } = await searchParams;
  const { sb } = await requireTenant();
  const { data } = co ? await sb.from("portal_checkouts").select("status, method, base_cents, fee_cents").eq("id", co).maybeSingle() : { data: null };
  const paid = data?.status === "paid";
  const processing = ["processing", "started", "checking"].includes(data?.status ?? "");
  return (
    <div className="card mx-auto max-w-lg space-y-3 text-center">
      <div className="text-3xl">{paid ? "✓" : "⏳"}</div>
      <div className="h2">{paid ? "Payment received" : processing ? "Payment submitted" : "Thanks"}</div>
      {data && <p className="text-sm text-slate-600">${fromCents(data.base_cents)} payment{data.fee_cents > 0 ? ` + $${fromCents(data.fee_cents)} credit card surcharge` : ""} by {data.method === "ach" ? "bank account" : "card"}.</p>}
      <p className="text-sm text-slate-600">
        {paid ? "It has been applied to your account." :
         data?.method === "ach" ? "Bank payments take 3–5 business days to clear. It will appear on your ledger once it does." :
         "It will appear on your ledger within a few minutes."}
      </p>
      <Link href="/portal" className="btn">Back to my account</Link>
    </div>
  );
}
