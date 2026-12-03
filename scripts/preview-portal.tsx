// Renders the resident portal home with sample data (no database) so the layout can be reviewed.
// Usage: npx tsx scripts/preview-portal.tsx <out dir>
import "./_react-global";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import tailwind from "@tailwindcss/postcss";
import { PortalHome, type PortalLease } from "../components/portal/home";
import { Badge, Stat } from "../components/ui";
import { money, date } from "../lib/format";

const out = process.argv[2] ?? "preview";
fs.mkdirSync(out, { recursive: true });
const LOGO = "https://amkorholdings.com/wp-content/uploads/2026/10/amkor-holdings-logo-768x121.jpg";

const sample = (over: Partial<PortalLease>): PortalLease => ({
  id: "l1", status: "active", rent_amount: 975, rent_due_day: 1, rent_frequency: "monthly",
  property: "Cedar St", unit: "2", address: "8364 Cedar St, Connelly Springs, NC",
  balance: 0, past_due: 0, oldest_unpaid_due: null, last_payment_date: "2026-12-01", processing: [],
  recent: [
    { id: "a", entry_date: "2026-12-01", description: "Payment (card)", debit: 0, credit: 975 },
    { id: "b", entry_date: "2026-12-01", description: "Rent - December 2026", debit: 975, credit: 0 },
    { id: "c", entry_date: "2026-11-02", description: "Payment (ACH)", debit: 0, credit: 975 },
    { id: "d", entry_date: "2026-11-01", description: "Rent - November 2026", debit: 975, credit: 0 },
  ], ...over,
});

function shell(inner: string, wide = false) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="style.css"></head><body>
  <div class="flex min-h-screen flex-col"><header class="border-b border-slate-200 bg-white"><div class="mx-auto flex max-w-2xl items-center justify-between px-4 py-3">
  <a class="flex items-center gap-3"><img src="${LOGO}" alt="Amkor Holdings" width="150" height="24" class="h-6 w-auto"><span class="hidden border-l border-slate-200 pl-3 text-sm text-slate-500 sm:inline">Resident portal</span></a>
  <button class="text-sm font-medium text-emerald-700">Sign out</button></div></header>
  <main class="mx-auto w-full max-w-2xl flex-1 p-4 md:py-8">${inner}</main>
  <footer class="border-t border-slate-200 bg-white py-4 text-center text-xs text-slate-500">Questions? Call or text <span class="font-medium text-slate-700">(704) 228-2540</span> · Amkor Holdings, LLC</footer></div></body></html>`;
}

// What tenants see today (previous layout), for comparison.
function Old({ l }: { l: PortalLease }) {
  const owes = l.balance;
  return (
    <div className="space-y-6">
      <div><h1 className="h1">Hi Maria</h1><div className="text-sm text-slate-500">(704) 555-0142 · maria@example.com</div></div>
      <div className="card space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-lg font-semibold">{l.property} #{l.unit} <Badge value={l.status} /></div>
            <div className="text-sm text-slate-500">{l.address}{" · "}Rent {money(l.rent_amount)} due on the {l.rent_due_day}st</div>
          </div>
          <a className="btn">Make a payment</a>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="Balance due" value={<span className={owes > 0 ? "text-red-700" : ""}>{money(owes)}</span>} />
          <Stat label="Past due" value={money(l.past_due)} sub={l.oldest_unpaid_due ? `since ${date(l.oldest_unpaid_due)}` : undefined} />
          <Stat label="Last payment" value={date(l.last_payment_date)} />
        </div>
        <a className="link text-sm">View full ledger →</a>
      </div>
      <div className="text-center text-xs text-slate-400">Questions about your account? Call or text the office.</div>
    </div>
  );
}

const pages: Record<string, string> = {
  "before-current-portal": shell(renderToStaticMarkup(<Old l={sample({})} />)),
  "after-paid-up": shell(renderToStaticMarkup(<PortalHome firstName="Maria" leases={[sample({})]} />)),
  "after-balance-due": shell(renderToStaticMarkup(<PortalHome firstName="Maria" leases={[sample({
    balance: 975, last_payment_date: "2026-11-02",
    recent: [{ id: "b", entry_date: "2026-12-01", description: "Rent - December 2026", debit: 975, credit: 0 }, { id: "c", entry_date: "2026-11-02", description: "Payment (ACH)", debit: 0, credit: 975 }, { id: "d", entry_date: "2026-11-01", description: "Rent - November 2026", debit: 975, credit: 0 }] })]} />)),
  "after-past-due": shell(renderToStaticMarkup(<PortalHome firstName="Maria" leases={[sample({
    balance: 1048.75, past_due: 1048.75, oldest_unpaid_due: "2026-11-01", last_payment_date: "2026-10-02",
    processing: [{ amount: "500.00", started: "2026-12-02" }],
    recent: [{ id: "f", entry_date: "2026-12-06", description: "Late fee", debit: 48.75, credit: 0 }, { id: "b", entry_date: "2026-12-01", description: "Rent - December 2026", debit: 975, credit: 0 }, { id: "d", entry_date: "2026-11-01", description: "Rent - November 2026", debit: 975, credit: 0 }] })]} />)),
};

(async () => {
  const css = await postcss([tailwind() as never]).process(fs.readFileSync("app/globals.css", "utf8"), { from: path.resolve("app/globals.css") });
  fs.writeFileSync(path.join(out, "style.css"), css.css);
  for (const [name, html] of Object.entries(pages)) fs.writeFileSync(path.join(out, name + ".html"), html);
  console.log("wrote", Object.keys(pages).join(", "));
})();
