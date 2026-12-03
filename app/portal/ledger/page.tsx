import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import type { LeaseRef } from "@/lib/types";

export default async function PortalLedger({ searchParams }: { searchParams: Promise<{ lease?: string }> }) {
  const { lease: leaseId } = await searchParams;
  const { sb } = await requireTenant();
  if (!leaseId) notFound();
  const { data: lease } = await sb.from("leases").select("id, units(unit_number, properties(name))").eq("id", leaseId).returns<LeaseRef[]>().maybeSingle();
  if (!lease) notFound();   // RLS hides leases that aren't this tenant's
  const { data: ledger } = await sb.from("ledger").select("*").eq("lease_id", leaseId).order("entry_date", { ascending: false }).order("created_at", { ascending: false });
  const { data: bal } = await sb.from("lease_balances").select("balance").eq("lease_id", leaseId).single();
  return (
    <div className="space-y-4">
      <Link href="/portal" className="link text-sm">← Back</Link>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="h1">Ledger</h1>
          <div className="text-sm text-slate-500">{lease.units.properties.name} #{lease.units.unit_number}</div>
        </div>
        <div className="text-right"><div className="label !mb-0">Current balance</div><div className="text-2xl font-semibold text-slate-900">{money(bal?.balance)}</div></div>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Date</th><th>Description</th><th className="text-right">Charge</th><th className="text-right">Payment</th><th className="text-right">Balance</th></tr></thead>
          <tbody>
            {(ledger ?? []).map((e) => (
              <tr key={e.kind + e.id}>
                <td className="whitespace-nowrap">{date(e.entry_date)}</td>
                <td>{e.description}</td>
                <td className="text-right">{Number(e.debit) ? money(e.debit) : ""}</td>
                <td className="text-right text-emerald-700">{Number(e.credit) ? money(e.credit) : ""}</td>
                <td className="text-right font-medium">{money(e.balance)}</td>
              </tr>
            ))}
            {(ledger ?? []).length === 0 && <tr><td colSpan={5} className="text-slate-500">No transactions yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
