"use client";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense } from "react";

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
  { items: [{ href: "/owners", label: "Owners" }, { href: "/accounting", label: "Accounting" }, { href: "/bank-accounts", label: "Bank accounts" }] },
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

  const active = (href: string) => {
    const [p, q] = href.split("?");
    if (q) return path === p && archived;                       // Past tenants
    if (p === "/tenants") return path.startsWith("/tenants") && !(path === "/tenants" && archived);
    if (p === "/") return path === "/";
    if (p === "/maintenance") return path === "/maintenance" || (path.startsWith("/maintenance/") && !path.startsWith("/maintenance/vendors"));
    return path === p || path.startsWith(p + "/");
  };

  return (
    <nav className="flex gap-1 overflow-x-auto px-3 pb-3 md:flex-col md:overflow-visible">
      {NAV.map((g, gi) => (
        <div key={gi} className="flex items-center gap-1 md:block md:space-y-0.5">
          {g.heading && <div className="hidden px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-slate-400 md:block">{g.heading}</div>}
          {g.items.map((it) => (
            <Link key={it.href} href={it.href}
              className={`block whitespace-nowrap rounded-lg px-3 py-2 text-sm ${g.heading ? "md:pl-5" : ""} ${active(it.href) ? "bg-emerald-50 font-medium text-emerald-800" : "text-slate-700 hover:bg-slate-100"}`}>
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
