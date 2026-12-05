import Link from "next/link";
import { getSettings } from "@/lib/listings";

export default async function ListingsLayout({ children }: { children: React.ReactNode }) {
  const s = await getSettings();
  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-slate-200">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Link href="/listings" className="text-lg font-bold text-emerald-800">{s.company_name.replace(/, LLC$/, "")} <span className="text-sm font-normal text-slate-500">· Available homes</span></Link>
          <div className="flex items-center gap-3 text-sm">
            {s.contact_phone && <a href={`tel:${s.contact_phone.replace(/\D/g, "")}`} className="link">{s.contact_phone}</a>}
            <a href={s.apply_url} className="btn" target="_blank" rel="noopener">Apply now</a>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">{children}</main>
      <footer className="mx-auto max-w-5xl px-4 py-8 text-center text-xs text-slate-400">
        {s.company_name} · {s.company_city}, {s.company_state} · <a href={s.website} className="hover:underline">{s.website.replace(/^https?:\/\//, "")}</a> · Equal Housing Opportunity
      </footer>
    </div>
  );
}
