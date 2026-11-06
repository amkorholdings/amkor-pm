import Link from "next/link";

const TABS = [
  ["/accounting", "Bank & card"],
  ["/accounting/review", "Brook's questions"],
  ["/accounting/journal", "Journal"],
  ["/accounting/reports", "Reports & taxes"],
  ["/accounting/connections", "Connections"],
] as const;

export function AccountingTabs({ current }: { current: string }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
      {TABS.map(([href, label]) => (
        <Link key={href} href={href} className={`rounded-lg px-3 py-1.5 text-sm ${current === href ? "bg-emerald-50 font-medium text-emerald-800" : "text-slate-600 hover:bg-slate-100"}`}>
          {label}
        </Link>
      ))}
    </div>
  );
}
