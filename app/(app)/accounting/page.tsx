import { requireStaff } from "@/lib/auth";
import { searchAll } from "@/lib/search";
import { TransactionTable } from "@/components/search-results";

const PLANNED = [
  ["Receipts", "Scan and file expense receipts against a property and vendor."],
  ["Bank accounts", "Operating, deposit and per-unit accounts with reconciliation."],
  ["Bills", "Vendor bills to pay, with approval and due dates."],
  ["Deposits", "Security deposits held per lease and their disposition."],
  ["Income", "Rent and fee income by property and period."],
  ["Owner payouts", "Statements and distributions to owners."],
  ["CPA export", "A clean year-end package for the accountant."],
];

export default async function Accounting({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const { sb } = await requireStaff();
  const r = q.trim() ? await searchAll(sb, q, { only: "transactions" }) : null;
  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
      <div className="card space-y-3">
        <div className="h2">Find a transaction</div>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Amount (975 or $1,125.50) or check / reference number" className="input max-w-md" />
          <button className="btn">Search</button>
        </form>
        {r && <TransactionTable r={r} />}
      </div>
      <p className="text-sm text-slate-600">Accounting is coming in a later stage. Planned sub-tabs:</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PLANNED.map(([t, d]) => (
          <div key={t} className="card">
            <div className="flex items-center justify-between"><div className="font-semibold text-slate-900">{t}</div><span className="badge bg-slate-100 text-slate-600">planned</span></div>
            <p className="mt-1 text-sm text-slate-600">{d}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
