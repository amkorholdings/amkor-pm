import Link from "next/link";
import { requireStaff } from "@/lib/auth";

const REPORTS: [string, string, string | null][] = [
  ["Rent roll", "Every unit with its tenant, rent, balance and past-due amount.", "/rent-roll"],
  ["Collections", "Past-due leases, who has been contacted and what was promised.", "/collections"],
  ["CSV export", "Download the collections list as a spreadsheet.", "/collections/export"],
  ["Delinquency / aging", "Balances grouped by 0-30, 31-60, 61-90 and 90+ days.", null],
  ["Tenant ledger", "Full charge and payment history for one tenant or lease.", null],
  ["Income by property", "Rent and fee income by property and month.", null],
  ["Expenses by property / vendor", "Maintenance and other costs by property and vendor.", null],
  ["Vacancy", "Vacant units, days vacant and lost rent.", null],
  ["Lease expirations", "Leases ending in the next 30, 60 and 90 days.", null],
  ["Deposits held", "Security deposits currently held per lease.", null],
  ["1099 vendor totals", "Year-to-date payments to each 1099 vendor.", null],
  ["Owner statements", "Income, expenses and payouts per owner.", null],
  ["Analysis", "Trends and portfolio performance over time.", null],
];

export default async function Reports() {
  await requireStaff();
  return (
    <div className="space-y-6">
      <h1 className="h1">Reports</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {REPORTS.map(([title, desc, href]) => {
          const body = (
            <>
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">{title}</div>
                {!href && <span className="badge bg-slate-100 text-slate-600">coming soon</span>}
              </div>
              <p className="mt-1 text-sm text-slate-600">{desc}</p>
            </>
          );
          return href
            ? href.endsWith("/export")
              ? <a key={title} href={href} className="card block hover:border-emerald-400">{body}</a>
              : <Link key={title} href={href} className="card block hover:border-emerald-400">{body}</Link>
            : <div key={title} className="card opacity-70">{body}</div>;
        })}
      </div>
    </div>
  );
}
