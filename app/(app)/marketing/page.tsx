import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { today } from "@/lib/format";
import { Stat } from "@/components/ui";
import { getListings } from "@/lib/listings";
import { CHANNEL_LABEL, renewalsDue } from "@/lib/marketing";
import { MarkPostedForm, PostButtons } from "./post-controls";

type Post = { id: string; unit_id: string; channel: string; external_url: string | null; posted_at: string; next_renew_on: string | null };

const short = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : "—";
const COLS = ["facebook", "craigslist", "nextdoor"] as const;

export default async function Marketing() {
  const { sb } = await requireStaff();
  const asOf = today();
  const [{ listings }, due, { data: posts }, { data: partners }] = await Promise.all([
    getListings(),
    renewalsDue(sb, asOf),
    sb.from("listing_posts").select("id, unit_id, channel, external_url, posted_at, next_renew_on").eq("status", "active").order("posted_at", { ascending: false }),
    sb.from("syndication_partners").select("kind, status"),
  ]);
  const byUnit = new Map<string, Map<string, Post>>();
  for (const p of (posts ?? []) as Post[]) {
    const m = byUnit.get(p.unit_id) ?? new Map();
    if (!m.has(p.channel)) m.set(p.channel, p);
    byUnit.set(p.unit_id, m);
  }
  const feeds = (partners ?? []).filter((p) => p.kind === "feed");
  const live = feeds.filter((p) => p.status === "live" || p.status === "approved").length;
  const applied = feeds.filter((p) => p.status === "applied" || p.status === "testing").length;
  const now = Date.now();

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="h1">Marketing</h1>
        <Link href="/marketing/syndication" className="btn-ghost">Syndication partners →</Link>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Listed units" value={listings.length} />
        <Stat label="Posts due for renewal" value={due.length} sub={due.length ? "Renew today" : "Nothing due"} />
        <Stat label="Feed partners" value={`${live} live`} sub={`${applied} applied / testing`} />
      </div>

      {due.length > 0 && (
        <div className="card overflow-x-auto">
          <div className="h2">Renewals due</div>
          <table className="table">
            <thead><tr><th>Unit</th><th>Channel</th><th>Posted</th><th>Renew by</th><th>Listing</th><th></th></tr></thead>
            <tbody>
              {due.map((r) => (
                <tr key={r.id}>
                  <td><Link className="link" href={`/marketing/${r.unit_id}`}>{r.property_name} #{r.unit_number}</Link></td>
                  <td>{CHANNEL_LABEL[r.channel] ?? r.channel}</td>
                  <td>{short(r.posted_at)}</td>
                  <td><span className="badge bg-red-100 text-red-800">{r.next_renew_on === asOf ? "due today" : `overdue · ${short(r.next_renew_on)}`}</span></td>
                  <td>{r.external_url ? <a className="link" href={r.external_url} target="_blank" rel="noreferrer">Open</a> : <span className="text-slate-400">no link</span>}</td>
                  <td><PostButtons id={r.id} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="card overflow-x-auto">
        <div className="h2">Listed units</div>
        <table className="table">
          <thead><tr><th>Property</th><th>Unit</th><th>Bd / Ba</th><th className="text-right">Rent</th><th className="text-right">Days listed</th><th className="text-right">Photos</th>
            {COLS.map((c) => <th key={c}>{CHANNEL_LABEL[c]}</th>)}<th></th></tr></thead>
          <tbody>
            {listings.map((l) => {
              const m = byUnit.get(l.id);
              const days = Math.max(0, Math.floor((now - new Date(l.updated_at).getTime()) / 86_400_000));
              return (
                <tr key={l.id}>
                  <td>{l.property_name}</td>
                  <td>#{l.unit_number}</td>
                  <td>{l.kind === "lot" ? "lot" : `${l.beds ?? "?"} / ${l.baths ?? "?"}`}</td>
                  <td className="text-right">${l.rent.toLocaleString()}</td>
                  <td className="text-right">{days}</td>
                  <td className={`text-right ${l.photos.length === 0 ? "font-medium text-red-700" : ""}`}>{l.photos.length}</td>
                  {COLS.map((c) => {
                    const p = m?.get(c);
                    if (!p) return <td key={c} className="text-slate-400">Not posted</td>;
                    const overdue = !!p.next_renew_on && p.next_renew_on <= asOf;
                    return (
                      <td key={c} className="text-xs">
                        <div className="whitespace-nowrap">
                          {p.external_url ? <a className="link" href={p.external_url} target="_blank" rel="noreferrer">Posted {short(p.posted_at)}</a> : <>Posted {short(p.posted_at)}</>}
                          {" · "}renew {short(p.next_renew_on)}
                          {overdue && <span className="badge ml-1 bg-red-100 text-red-800">overdue</span>}
                        </div>
                        <div className="mt-1"><PostButtons id={p.id} /></div>
                      </td>
                    );
                  })}
                  <td className="space-y-1">
                    <Link className="btn-ghost text-xs" href={`/marketing/${l.id}`}>Kit</Link>
                    <MarkPostedForm unitId={l.id} />
                  </td>
                </tr>
              );
            })}
            {listings.length === 0 && <tr><td colSpan={10} className="text-slate-500">No listed units. Mark a vacant unit as listed (with a market rent) to see it here.</td></tr>}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-slate-500">
          Facebook Marketplace listings expire after 7 days unless renewed; renew from the Facebook app (Marketplace → Your listings → Renew) then click Renewed here.
        </p>
      </div>
    </div>
  );
}
