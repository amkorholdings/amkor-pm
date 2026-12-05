import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName } from "@/lib/format";
import { RECEIPT_STATUSES, receiptLabel, receiptTone } from "./status";

type Row = {
  id: string; status: string; claimed_amount: number | null; claimed_date: string | null; extracted_amount: number | null; extracted_date: string | null;
  extracted_institution: string | null; extracted_account_last4: string | null; confidence: number | null; payment_id: string | null; created_at: string;
  tenants: { id: string; first_name: string; last_name: string } | null;
  units: { unit_number: string; properties: { name: string } } | null;
  payments: { id: string; lease_id: string } | null;
  bank_transactions: { posted_date: string } | null;
};

export default async function Receipts({ searchParams }: { searchParams: Promise<{ status?: string; message?: string }> }) {
  const { status } = await searchParams;
  const { sb } = await requireStaff();
  const { data } = await sb.from("deposit_receipts")
    .select("id, status, claimed_amount, claimed_date, extracted_amount, extracted_date, extracted_institution, extracted_account_last4, confidence, payment_id, created_at, tenants(id, first_name, last_name), units(unit_number, properties(name)), payments(id, lease_id), bank_transactions(posted_date)")
    .order("created_at", { ascending: false }).limit(500).returns<Row[]>();
  const all = data ?? [];
  const rows = status && (RECEIPT_STATUSES as readonly string[]).includes(status) ? all.filter((r) => r.status === status) : all;
  return (
    <div className="space-y-4">
      <Link href="/payments" className="link text-sm">← Payments</Link>
      <h1 className="h1">Deposit receipts</h1>
      <div className="text-sm text-slate-500">Receipts tenants uploaded for shared-branch deposits: read automatically, posted when everything agrees, then matched against the bank feed.</div>
      <div className="flex flex-wrap gap-2 text-sm">
        <Link href="/payments/receipts" className={`badge ${!status ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700"}`}>all ({all.length})</Link>
        {RECEIPT_STATUSES.map((s) => (
          <Link key={s} href={`/payments/receipts?status=${s}`} className={`badge ${status === s ? "bg-emerald-700 text-white" : receiptTone[s]}`}>{receiptLabel(s)} ({all.filter((r) => r.status === s).length})</Link>
        ))}
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Uploaded</th><th>Tenant</th><th>Unit</th><th className="text-right">Tenant entered</th><th className="text-right">Receipt reads</th><th>Date</th><th>Institution</th><th>Acct</th><th>Conf.</th><th>Status</th><th>Payment</th><th>Bank match</th><th></th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap">{date(r.created_at)}</td>
                <td>{r.tenants ? <Link className="link" href={`/tenants/${r.tenants.id}`}>{fullName(r.tenants)}</Link> : "—"}</td>
                <td className="whitespace-nowrap">{r.units ? `${r.units.properties.name} #${r.units.unit_number}` : ""}</td>
                <td className="text-right">{r.claimed_amount != null ? money(r.claimed_amount) : "—"}</td>
                <td className="text-right">{r.extracted_amount != null ? money(r.extracted_amount) : "—"}</td>
                <td className="whitespace-nowrap">{date(r.extracted_date ?? r.claimed_date)}</td>
                <td className="max-w-[10rem] truncate">{r.extracted_institution ?? ""}</td>
                <td className="font-mono text-xs">{r.extracted_account_last4 ?? ""}</td>
                <td>{r.confidence != null ? `${Math.round(Number(r.confidence) * 100)}%` : ""}</td>
                <td><span className={`badge ${receiptTone[r.status] ?? "bg-slate-100 text-slate-700"}`}>{receiptLabel(r.status)}</span></td>
                <td>{r.payments ? <Link className="link" href={`/leases/${r.payments.lease_id}`}>posted</Link> : "—"}</td>
                <td className="whitespace-nowrap">{r.bank_transactions ? date(r.bank_transactions.posted_date) : "—"}</td>
                <td><Link className="link" href={`/payments/receipts/${r.id}`}>Open</Link></td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={13} className="text-slate-500">Nothing in this view.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
