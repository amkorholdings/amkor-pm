import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { APP_URL, getListings } from "@/lib/listings";
import { CopyButton } from "../copy-button";
import { saveSyndicationPartner } from "../actions";

const STATUSES = ["not_started", "applied", "testing", "approved", "live", "declined", "paused"];
type Partner = {
  id: string; key: string; name: string; kind: string; feed_url: string | null; apply_url: string | null; contact: string | null;
  status: string; applied_on: string | null; approved_on: string | null; account_email: string | null; notes: string | null;
};

export default async function Syndication() {
  const { sb } = await requireStaff();
  const [{ data }, { listings, settings }] = await Promise.all([
    sb.from("syndication_partners").select("*").order("kind").order("name"),
    getListings(),
  ]);
  const partners = (data ?? []) as Partner[];
  const abs = (u: string | null) => (u ? (u.startsWith("http") ? u : `${APP_URL()}${u}`) : null);
  const markets = Array.from(new Set(listings.map((l) => l.city).filter(Boolean))).join(", ") || "Hickory & Gastonia, NC";
  const phone = "(704) 228-2540";

  return (
    <div className="space-y-6">
      <div>
        <Link href="/marketing" className="link text-sm">← Marketing</Link>
        <h1 className="h1">Syndication partners</h1>
        <p className="text-sm text-slate-500">Track feed applications. Feeds only show listed, vacant units with a rent. Currently {listings.length} unit(s).</p>
      </div>

      <div className="card space-y-1 text-sm">
        <div className="h2">Feed URLs</div>
        {[["Zillow / Trulia / HotPads (hotPadsItems XML)", "/feeds/zillow.xml"], ["MITS XML (Apartments.com, Zumper, Rent.com)", "/feeds/mits.xml"], ["JSON (agents / Make)", "/feeds/listings.json"]].map(([label, path]) => (
          <div key={path} className="flex flex-wrap items-center gap-2">
            <span className="w-80 text-slate-600">{label}</span>
            <code className="rounded bg-slate-100 px-2 py-1 text-xs">{abs(path)}</code>
            <CopyButton text={abs(path)!} />
          </div>
        ))}
      </div>

      <div className="space-y-4">
        {partners.map((p) => (
          <div key={p.id} className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="h2 !mb-0">{p.name}</div>
                <div className="text-xs text-slate-500">{p.kind}{p.contact ? ` · ${p.contact}` : ""}</div>
              </div>
              <div className="flex gap-2">
                {p.apply_url && <a className="btn-ghost text-xs" href={p.apply_url} target="_blank" rel="noreferrer">Apply / open site</a>}
              </div>
            </div>
            {p.feed_url && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-slate-600">Feed URL:</span>
                <code className="rounded bg-slate-100 px-2 py-1 text-xs">{abs(p.feed_url)}</code>
                <CopyButton text={abs(p.feed_url)!} />
              </div>
            )}
            <form action={saveSyndicationPartner} className="grid gap-3 sm:grid-cols-5">
              <input type="hidden" name="id" value={p.id} />
              <div><label className="label">Status</label>
                <select name="status" className="input" defaultValue={p.status}>{STATUSES.map((s) => <option key={s} value={s}>{s.replaceAll("_", " ")}</option>)}</select></div>
              <div><label className="label">Applied on</label><input type="date" name="applied_on" className="input" defaultValue={p.applied_on ?? ""} /></div>
              <div><label className="label">Approved on</label><input type="date" name="approved_on" className="input" defaultValue={p.approved_on ?? ""} /></div>
              <div className="sm:col-span-2"><label className="label">Account email</label><input name="account_email" className="input" defaultValue={p.account_email ?? ""} /></div>
              <div className="sm:col-span-5"><label className="label">Notes</label><textarea name="notes" rows={2} className="input" defaultValue={p.notes ?? ""} /></div>
              <div><button className="btn">Save</button></div>
            </form>
            {p.kind === "feed" && (
              <details className="rounded-lg bg-slate-50 p-3 text-sm">
                <summary className="cursor-pointer font-medium">What to submit</summary>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-slate-700">
                  <li>Company name: Amkor Holdings, LLC</li>
                  <li>Contact: manager@amkorholdings.com, phone {phone}</li>
                  <li>Feed format: {p.key === "zillow" ? "hotPadsItems 2.1 XML (Zillow Rental Network bulk feed)" : "MITS 4.1-style PhysicalProperty XML"} at {abs(p.feed_url)}</li>
                  <li>Number of units: {listings.length} currently listed (grows as homes become vacant)</li>
                  <li>Markets: Hickory &amp; Gastonia, NC ({markets})</li>
                  <li>Property type: manufactured / mobile home community rentals; every listing includes photos, rent, deposit and availability.</li>
                </ul>
              </details>
            )}
          </div>
        ))}
        {partners.length === 0 && <div className="card text-sm text-slate-500">No partners found. Has migration 0016 been applied?</div>}
      </div>
    </div>
  );
}
