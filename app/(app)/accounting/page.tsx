import { requireStaff } from "@/lib/auth";

const PLANNED = [
  ["Receipts", "Scan and file expense receipts against a property and vendor."],
  ["Bank accounts", "Operating, deposit and per-unit accounts with reconciliation."],
  ["Bills", "Vendor bills to pay, with approval and due dates."],
  ["Deposits", "Security deposits held per lease and their disposition."],
  ["Income", "Rent and fee income by property and period."],
  ["Owner payouts", "Statements and distributions to owners."],
  ["CPA export", "A clean year-end package for the accountant."],
];

export default async function Accounting() {
  await requireStaff();
  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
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
