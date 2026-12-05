import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { getListings } from "@/lib/listings";
import { CHANNEL_LABEL, craigslistKit, craigslistSite, facebookKit, type Kit } from "@/lib/marketing";
import { CopyButton } from "../copy-button";
import { MarkPostedForm, PostButtons } from "../post-controls";

const short = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" }) : "—";

function Row({ label, value }: { label: string; value: string }) {
  if (!value) return null;
  return (
    <div className="flex items-center gap-2">
      <div className="w-32 shrink-0 text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="min-w-0 flex-1 break-words rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">{value}</div>
      <CopyButton text={value} />
    </div>
  );
}

function KitFields({ kit, extra }: { kit: Kit; extra?: [string, string][] }) {
  return (
    <div className="space-y-2">
      <Row label="Title" value={kit.title} />
      <Row label="Price" value={String(kit.price)} />
      <Row label="Property type" value={kit.propertyType} />
      <Row label="Bedrooms" value={kit.bedrooms} />
      <Row label="Bathrooms" value={kit.bathrooms} />
      <Row label="Square feet" value={kit.sqft} />
      <Row label="Location" value={kit.location} />
      <Row label="Available" value={kit.availableDate} />
      {(extra ?? []).map(([k, v]) => <Row key={k} label={k} value={v} />)}
      <div className="flex items-start gap-2">
        <div className="w-32 shrink-0 pt-2 text-xs font-medium uppercase tracking-wide text-slate-500">Description</div>
        <textarea readOnly rows={14} className="input min-w-0 flex-1 font-mono text-xs" value={kit.description} />
        <CopyButton text={kit.description} />
      </div>
    </div>
  );
}

export default async function MarketingKit({ params }: { params: Promise<{ unitId: string }> }) {
  const { unitId } = await params;
  const { sb } = await requireStaff();
  const { listings, settings } = await getListings(unitId);
  const l = listings[0];
  if (!l) notFound();
  const fb = facebookKit(l, settings);
  const cl = craigslistKit(l, settings);
  const site = craigslistSite(l.city);
  const { data: posts } = await sb.from("listing_posts")
    .select("id, channel, external_url, posted_at, next_renew_on, status").eq("unit_id", unitId).neq("status", "removed").order("posted_at", { ascending: false });

  return (
    <div className="space-y-6">
      <div>
        <Link href="/marketing" className="link text-sm">← Marketing</Link>
        <h1 className="h1">Posting kit: {l.property_name} #{l.unit_number}</h1>
        <div className="text-sm text-slate-500">{fb.title}</div>
      </div>

      <div className="card overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="h2">Posts for this unit</div>
          <MarkPostedForm unitId={l.id} />
        </div>
        <table className="table">
          <thead><tr><th>Channel</th><th>Posted</th><th>Renew by</th><th>Listing</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {(posts ?? []).map((p) => (
              <tr key={p.id}>
                <td>{CHANNEL_LABEL[p.channel] ?? p.channel}</td>
                <td>{short(p.posted_at)}</td>
                <td>{short(p.next_renew_on)}</td>
                <td>{p.external_url ? <a className="link" href={p.external_url} target="_blank" rel="noreferrer">Open</a> : "—"}</td>
                <td>{p.status}</td>
                <td><PostButtons id={p.id} /></td>
              </tr>
            ))}
            {(posts ?? []).length === 0 && <tr><td colSpan={6} className="text-slate-500">Not posted anywhere yet.</td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="h2">Photos ({l.photos.length})</div>
          {l.photos.length > 0 && <a className="btn" href={`/api/marketing/photos/${l.id}`}>Download all photos (zip)</a>}
        </div>
        {l.photos.length === 0 ? <p className="text-sm text-red-700">No photos yet. Add them on the unit page first; Marketplace listings need photos.</p> : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {l.photos.map((p, i) => (
              <a key={p.url} href={p.url} target="_blank" rel="noreferrer" className="block text-xs text-slate-500">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.url} alt={p.caption ?? `Photo ${i + 1}`} className="aspect-[4/3] w-full rounded-lg border border-slate-200 object-cover" loading="lazy" />
                <span className="link">Photo {i + 1}</span>
              </a>
            ))}
          </div>
        )}
      </div>

      <div className="card space-y-4" id="facebook">
        <div className="h2">Facebook Marketplace</div>
        <KitFields kit={fb} extra={[["Category", fb.category]]} />
        <div>
          <div className="label">Steps</div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>Download the photos above (zip) to your phone or computer.</li>
            <li>In Facebook: Marketplace → Create new listing → Home for Rent.</li>
            <li>Rental type: Mobile home{l.kind === "lot" ? " (or Land if the lot option is not offered)" : ""}. Fill in price, bedrooms, bathrooms and square feet from the boxes above.</li>
            <li>Paste the title and description. The phone number is at the top and bottom because Facebook sometimes strips links.</li>
            <li>Add the photos in order (first photo is the cover).</li>
            <li>Location: use the community address above.</li>
            <li>Publish. If Facebook asks any auto-questions, answer with the phone number {(fb.description.match(/\(\d{3}\) \d{3}-\d{4}/) ?? [""])[0]}.</li>
            <li>Copy the listing URL, then click &quot;Mark posted&quot; above. It will need renewing in 7 days (Marketplace → Your listings → Renew).</li>
          </ol>
        </div>
      </div>

      <div className="card space-y-4" id="craigslist">
        <div className="h2">Craigslist</div>
        <KitFields kit={cl} extra={[["City", cl.city], ["Postal code", cl.postalCode], ["Street", cl.street], ["Housing type", cl.housingType], ["Pets", cl.petsOk]]} />
        <div>
          <div className="label">Steps</div>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700">
            <li>Post on the <a className="link" href={site.url} target="_blank" rel="noreferrer">{site.name} Craigslist site</a> ({l.city} is in the {site.name} area). Hickory covers Hickory, Hildebran, Connelly Springs and Longview; Charlotte covers Gastonia and Stanley.</li>
            <li>Create a posting → housing offered → apartments / housing for rent.</li>
            <li>Housing type: manufactured. Enter the price, square feet, bedrooms, bathrooms, pets and the location fields from the boxes above.</li>
            <li>Paste the title and description. Plain text only; blank lines are kept.</li>
            <li>Upload the photos, confirm the map location, and publish through the email confirmation link.</li>
            <li>Copy the listing URL, then click &quot;Mark posted&quot; above (Craigslist posts can be renewed after 48 hours once they expire; the default reminder is 7 days).</li>
          </ol>
        </div>
      </div>
    </div>
  );
}
