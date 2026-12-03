import Link from "next/link";
import { money, price, date } from "@/lib/format";

export type PortalEntry = { id: string; entry_date: string; description: string | null; debit: number | string; credit: number | string };
export type PortalLease = {
  id: string; status: string; rent_amount: number | string; rent_due_day: number; rent_frequency: string | null;
  property: string; unit: string; address: string;
  balance: number; past_due: number; oldest_unpaid_due: string | null; last_payment_date: string | null;
  processing: { amount: string; started: string }[];
  recent: PortalEntry[];
};

const ordinal = (n: number) => { const s = ["th", "st", "nd", "rd"], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const per = (f: string | null) => (f === "yearly" ? "year" : f === "quarterly" ? "quarter" : f === "weekly" ? "week" : "month");

export function PortalHome({ firstName, leases }: { firstName: string; leases: PortalLease[] }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold text-slate-900">Hi {firstName}</h1>
      {leases.length === 0 && (
        <div className="card text-sm text-slate-600">No lease is linked to your account yet. Call or text the office and we&apos;ll get it connected.</div>
      )}
      {leases.map((l) => <LeaseCard key={l.id} l={l} />)}
    </div>
  );
}

function LeaseCard({ l }: { l: PortalLease }) {
  const ended = l.status === "ended";
  const owes = l.balance;
  const tone = ended ? "slate" : l.past_due > 0 ? "red" : owes > 0 ? "amber" : "emerald";
  const heading = ended ? "Lease ended" : l.past_due > 0 ? "Past due" : owes > 0 ? "Balance due" : owes < 0 ? "Credit on your account" : "You're all paid up";
  const colors: Record<string, string> = {
    red: "border-red-200 bg-red-50 text-red-800", amber: "border-amber-200 bg-amber-50 text-amber-900",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900", slate: "border-slate-200 bg-slate-50 text-slate-700",
  };
  return (
    <section className="card space-y-5 !p-0 overflow-hidden">
      <div className="px-5 pt-5">
        <div className="text-lg font-semibold text-slate-900">{l.property} #{l.unit}</div>
        <div className="text-sm text-slate-500">{l.address}</div>
      </div>

      <div className={`mx-5 flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 ${colors[tone]}`}>
        <div>
          <div className="text-xs font-medium uppercase tracking-wide opacity-80">{heading}</div>
          <div className="text-4xl font-semibold tracking-tight">{owes < 0 ? money(-owes) : money(owes)}</div>
          {l.past_due > 0 && (
            <div className="mt-1 text-sm">
              {Math.abs(l.past_due - owes) < 0.005 ? "Unpaid" : `${money(l.past_due)} of this is past due`}
              {l.oldest_unpaid_due ? ` since ${date(l.oldest_unpaid_due)}` : ""}
            </div>
          )}
        </div>
        {!ended && <Link href={`/portal/pay?lease=${l.id}`} className="btn !px-5 !py-3 !text-base">{owes <= 0 ? "Pre-Pay Rent & Fees" : "Pay Rent & Fees"}</Link>}
      </div>

      {l.processing.length > 0 && (
        <div className="mx-5 rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
          {l.processing.map((x, i) => (
            <div key={i}>Your bank payment of ${x.amount} (started {date(x.started)}) is processing. Bank payments take 3–5 business days and will show here once they clear.</div>
          ))}
        </div>
      )}

      <dl className="mx-5 grid grid-cols-3 divide-x divide-slate-100 text-sm">
        <div className="pr-3"><dt className="label">Rent</dt><dd className="font-medium text-slate-900">{price(l.rent_amount)}<span className="font-normal text-slate-500">/{per(l.rent_frequency)}</span></dd></div>
        <div className="px-3"><dt className="label">Due</dt><dd className="font-medium text-slate-900">{ordinal(l.rent_due_day)}</dd></div>
        <div className="pl-3"><dt className="label">Last payment</dt><dd className="font-medium text-slate-900">{date(l.last_payment_date)}</dd></div>
      </dl>

      <div className="border-t border-slate-100">
        <div className="flex items-center justify-between px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">Recent activity</div>
          <Link href={`/portal/ledger?lease=${l.id}`} className="link text-sm">Full ledger →</Link>
        </div>
        {l.recent.length === 0 ? (
          <div className="px-5 pb-5 text-sm text-slate-500">No transactions yet.</div>
        ) : (
          <ul className="divide-y divide-slate-100 pb-2">
            {l.recent.map((e) => {
              const pay = Number(e.credit) > 0;
              return (
                <li key={e.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                  <div className="min-w-0"><div className="truncate text-slate-900">{e.description}</div><div className="text-xs text-slate-500">{date(e.entry_date)}</div></div>
                  <div className={`shrink-0 font-medium ${pay ? "text-emerald-700" : "text-slate-900"}`}>{pay ? `− ${money(e.credit)}` : money(e.debit)}</div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
