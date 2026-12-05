"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef } from "react";

type Item = { href: string; label: string };
type Group = { heading?: string; items: Item[] };

export const NAV: Group[] = [
  { items: [{ href: "/", label: "Dashboard" }] },
  { heading: "Leasing", items: [
    { href: "/tenants", label: "Tenants" }, { href: "/tenants?archived=1", label: "Past tenants" },
    { href: "/leasing/prospects", label: "Prospects" }, { href: "/leasing/applicants", label: "Applicants" },
    { href: "/leases", label: "Leases" },
  ] },
  { heading: "Properties", items: [{ href: "/properties", label: "Properties" }, { href: "/units", label: "Units" }, { href: "/marketing", label: "Marketing" }] },
  { items: [{ href: "/owners", label: "Owners" }, { href: "/payments", label: "Payments" }, { href: "/accounting", label: "Accounting" }] },
  { heading: "Maintenance", items: [{ href: "/maintenance", label: "Requests" }, { href: "/maintenance/vendors", label: "Vendors" }] },
  { items: [
    { href: "/tasks", label: "Tasks" }, { href: "/communications", label: "Communications" }, { href: "/collections", label: "Collections" },
    { href: "/calendar", label: "Calendars" }, { href: "/reports", label: "Reports" }, { href: "/integrations", label: "Integrations" },
    { href: "/settings", label: "Settings" },
  ] },
];

function NavInner() {
  const path = usePathname();
  const sp = useSearchParams();
  const archived = sp.get("archived") === "1";
  const navRef = useRef<HTMLElement>(null);
  // On phones the menu scrolls sideways: keep the selected tab in view.
  useEffect(() => {
    const nav = navRef.current;
    const el = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !el) return;
    const center = () => {
      if (nav.scrollWidth <= nav.clientWidth) return;            // desktop sidebar: nothing to scroll
      const n = nav.getBoundingClientRect(), e = el.getBoundingClientRect();
      nav.scrollTo({ left: nav.scrollLeft + (e.left - n.left) - (n.width - e.width) / 2 });
    };
    // Layout can settle late (fonts, hydration); retry a few times until the menu is actually scrollable.
    const ids = [0, 150, 500, 1200].map((ms) => window.setTimeout(center, ms));
    window.addEventListener("resize", center);
    return () => { ids.forEach(clearTimeout); window.removeEventListener("resize", center); };
  }, [path, archived]);

  const active = (href: string) => {
    const [p, q] = href.split("?");
    if (q) return path === p && archived;                       // Past tenants
    if (p === "/tenants") return path.startsWith("/tenants") && !(path === "/tenants" && archived);
    if (p === "/") return path === "/";
    if (p === "/maintenance") return path === "/maintenance" || (path.startsWith("/maintenance/") && !path.startsWith("/maintenance/vendors"));
    return path === p || path.startsWith(p + "/");
  };

  return (
    <nav ref={navRef} className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
      {NAV.map((g, gi) => (
        <div key={gi} className="flex items-center gap-1 md:block md:space-y-0.5">
          {g.heading && <div className="hidden px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400 md:block">{g.heading}</div>}
          {g.items.map((it) => (
            <Link key={it.href} href={it.href}
              aria-current={active(it.href) ? "page" : undefined}
              className={`block whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors md:rounded-lg md:border-b-0 md:border-l-4 ${g.heading ? "md:pl-4" : ""} ${active(it.href) ? "border-emerald-700 bg-emerald-700 font-semibold text-white md:border-emerald-900" : "border-transparent text-slate-700 hover:bg-slate-100 active:bg-emerald-100"}`}>
              {it.label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  );
}

export function AppNav() {
  return <Suspense fallback={<nav className="h-10" />}><NavInner /></Suspense>;
}
