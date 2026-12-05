import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { METHODS } from "@/components/ui";
import { t, tenantLang } from "@/lib/portal-i18n";

type P = {
  id: string; lease_id: string; amount: number; payment_date: string; method: string; reference: string | null;
  processor_fee: number; returned_at: string | null; leases: { units: { unit_number: string; properties: { name: string } } } | null;
};

type Rcpt = { id: string; status: string; claimed_amount: number | null; extracted_amount: number | null; claimed_date: string | null; extracted_date: string | null; created_at: string };
const RECEIPT_WORDS: Record<string, [string, string]> = {
  received: ["Received", "bg-slate-100 text-slate-700"], reading: ["Received", "bg-slate-100 text-slate-700"],
  posted_unverified: ["Posted — awaiting bank confirmation", "bg-amber-100 text-amber-800"], verified: ["Confirmed", "bg-emerald-100 text-emerald-800"],
  mismatch: ["Needs review", "bg-orange-100 text-orange-800"], manual: ["Needs review", "bg-orange-100 text-orange-800"], not_found: ["Needs review", "bg-orange-100 text-orange-800"],
  rejected: ["Not accepted — please call the office", "bg-slate-100 text-slate-600"],
};

export default async function PortalPayments() {
  const { sb, tenantId } = await requireTenant();
  const lang = await tenantLang(sb, tenantId);
  // RLS limits payments to this tenant's leases.
  const { data } = await sb.from("payments").select("id, lease_id, amount, payment_date, method, reference, processor_fee, returned_at, leases(units(unit_number, properties(name)))")
    .is("voided_at", null).order("payment_date", { ascending: false }).order("created_at", { ascending: false }).limit(200).returns<P[]>();
  const { data: receipts } = await sb.from("deposit_receipts").select("id, status, claimed_amount, extracted_amount, claimed_date, extracted_date, created_at")
    .order("created_at", { ascending: false }).limit(20).returns<Rcpt[]>();
  const label = (m: string) => METHODS.find((x) => x[0] === m)?.[1] ?? m;
  return (
    <div className="space-y-4">
      <h1 className="h1">{t(lang, "title.payments")}</h1>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Date</th><th>Unit</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th><th className="text-right">Fee</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {(data ?? []).map((p) => (
              <tr key={p.id}>
                <td className="whitespace-nowrap">{date(p.payment_date)}</td>
                <td className="whitespace-nowrap">{p.leases ? `${p.leases.units.properties.name} #${p.leases.units.unit_number}` : ""}</td>
                <td>{label(p.method)}</td>
                <td className="max-w-[10rem] truncate text-xs text-slate-500">{p.reference ?? ""}</td>
                <td className="text-right">{money(p.amount)}</td>
                <td className="text-right">{Number(p.processor_fee) ? money(p.processor_fee) : ""}</td>
                <td>{p.returned_at ? <span className="badge bg-red-100 text-red-800">returned</span> : <span className="badge bg-emerald-100 text-emerald-800">posted</span>}</td>
                <td><Link href={`/portal/payments/${p.id}`} className="link text-xs">Receipt</Link></td>
              </tr>
            ))}
            {(data ?? []).length === 0 && <tr><td colSpan={8} className="text-slate-500">No payments yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {(receipts ?? []).length > 0 && (
        <div className="card overflow-x-auto">
          <div className="h2 mb-2">Deposit receipts you sent us</div>
          <table className="table">
            <thead><tr><th>Sent</th><th>Deposit date</th><th className="text-right">Amount</th><th>Status</th></tr></thead>
            <tbody>
              {(receipts ?? []).map((r) => {
                const [word, tone] = RECEIPT_WORDS[r.status] ?? ["Received", "bg-slate-100 text-slate-700"];
                const amt = r.extracted_amount ?? r.claimed_amount;
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{date(r.created_at)}</td>
                    <td className="whitespace-nowrap">{date(r.extracted_date ?? r.claimed_date)}</td>
                    <td className="text-right">{amt != null ? money(amt) : ""}</td>
                    <td><span className={`badge ${tone}`}>{word}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
