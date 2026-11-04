import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripeConfigured } from "@/lib/stripe";
import { increaseConfig } from "@/lib/increase";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";
type Status = "connected" | "not set up" | "planned" | "via Make";
const tone: Record<Status, string> = {
  connected: "bg-emerald-100 text-emerald-800", "not set up": "bg-amber-100 text-amber-800",
  planned: "bg-slate-100 text-slate-600", "via Make": "bg-sky-100 text-sky-800",
};
type Svc = { name: string; status: Status; note: string; href?: string };

export default async function Integrations() {
  await requireStaff();
  const db = supabaseAdmin();
  const [{ data: st }, { data: dump }] = await Promise.all([
    db.from("settings").select("quo_webhook_key, retell_webhook_key, agent_update_webhook").eq("id", 1).maybeSingle(),
    db.from("import_dumps").select("processed_at").eq("source", "buildium-delta").not("processed_at", "is", null).order("processed_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const set = (v: string | null | undefined): Status => (v ? "connected" : "not set up");
  const [stripeOn, increaseOn] = await Promise.all([stripeConfigured(), increaseConfig().then((c) => !!c)]);
  const services: Svc[] = [
    { name: "Supabase", status: "connected", note: "Database, logins and file storage." },
    { name: "Vercel", status: "connected", note: "Hosting for this app." },
    { name: "Stripe", status: stripeOn ? "connected" : "not set up", note: "Tenant card and ACH payments, and autopay.", href: "/settings#payments" },
    { name: "Increase", status: increaseOn ? "connected" : "not set up", note: "Bank accounts; transfers to each unit's account numbers post to the lease.", href: "/settings#bank" },
    { name: "Quo webhook", status: set(st?.quo_webhook_key), note: "Texts and calls flow into Communications.", href: "/settings" },
    { name: "Retell webhook", status: set(st?.retell_webhook_key), note: "Voice agent calls and transcripts.", href: "/settings" },
    { name: "Make agent-update webhook", status: set(st?.agent_update_webhook), note: "Delivers your instructions to the agents.", href: "/settings" },
    { name: "Buildium sync", status: dump?.processed_at ? "connected" : "not set up", note: dump?.processed_at ? `Last delta processed ${date(dump.processed_at)}.` : "No delta import processed yet." },
    { name: "DocuSeal", status: "planned", note: "E-signature for leases." },
    { name: "Jotform", status: "via Make", note: "Applications, used by the agents." },
    { name: "RentButter", status: "via Make", note: "Rent reporting and payment plans, used by the agents." },
    { name: "Didit", status: "via Make", note: "ID verification, used by the agents." },
    { name: "Zillow feed", status: "connected", note: "Listing feed for Zillow and partners.", href: "/feeds/zillow.xml" },
    { name: "Apartments (MITS) feed", status: "connected", note: "Listing feed for Apartments.com and partners.", href: "/feeds/mits.xml" },
  ];
  return (
    <div className="space-y-6">
      <h1 className="h1">Integrations</h1>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {services.map((s) => (
          <div key={s.name} className="card">
            <div className="flex items-center justify-between gap-2"><div className="font-semibold text-slate-900">{s.name}</div><span className={`badge ${tone[s.status]}`}>{s.status}</span></div>
            <p className="mt-1 text-sm text-slate-600">{s.note}</p>
            {s.href && (s.href.startsWith("/feeds") ? <a className="link text-xs" href={s.href}>Open feed</a> : <Link className="link text-xs" href={s.href}>Configure</Link>)}
          </div>
        ))}
      </div>
    </div>
  );
}
