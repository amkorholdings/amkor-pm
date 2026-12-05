import Link from "next/link";
import { headers } from "next/headers";
import { t, type Lang, type Key } from "@/lib/portal-i18n";

const LINKS: { href: string; key: Key }[] = [
  { href: "/portal", key: "nav.home" },
  { href: "/portal/pay", key: "nav.pay" },
  { href: "/portal/autopay", key: "nav.autopay" },
  { href: "/portal/payments", key: "nav.payments" },
  { href: "/portal/maintenance", key: "nav.maintenance" },
  { href: "/portal/documents", key: "nav.documents" },
  { href: "/portal/profile", key: "nav.profile" },
];

export default async function PortalNav({ lang = "en" }: { lang?: Lang }) {
  const path = (await headers()).get("x-pathname") ?? "";
  const active = (href: string) => (href === "/portal" ? path === "/portal" || path.startsWith("/portal/ledger") : path.startsWith(href));
  return (
    <nav className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-3xl gap-1 overflow-x-auto px-4 text-sm">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href}
            className={`whitespace-nowrap border-b-2 px-3 py-2 ${active(l.href) ? "rounded-t-lg border-emerald-700 bg-emerald-700 font-semibold text-white" : "border-transparent text-slate-600 hover:text-slate-900 active:bg-emerald-100"}`}>
            {t(lang, l.key)}
          </Link>
        ))}
      </div>
    </nav>
  );
}
