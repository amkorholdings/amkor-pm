import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money } from "@/lib/format";
import { cleanStreet, forListingSites, type Listing } from "@/lib/feeds";
import { APP_URL, getListings } from "@/lib/listings";

export const dynamic = "force-dynamic";

const SITES = [
  {
    name: "Zillow, Trulia, HotPads", feed: "/feeds/zillow.xml", cost: "Free",
    how: "Fill in Zillow's Rentals Integrations intake form (zillowgroup.com → Developers → Rentals feed integrations) with the feed link. After approval Zillow tests the feed on your real listings for about 4–6 weeks, then it goes live.",
  },
  {
    name: "Apartments.com network (Apartments.com, Homes.com, ForRent, ApartmentFinder, ApartmentHomeLiving)", feed: "/feeds/mits.xml", cost: "Free basic listings for small landlords; paid ads optional",
    how: "Request a data feed at apartments.com/advertise/advfeeds or email industryrelations@apartments.com with the feed link.",
  },
  {
    name: "Zumper (also PadMapper)", feed: "/feeds/mits.xml", cost: "Free to post by hand; feeds are for 50+ properties or paid (feeds@zumper.com)",
    how: "Zumper only takes free custom feeds from companies with 50+ properties (directlistings@zumper.com). Until then, post on zumper.com by hand with the For rent kit below. Each home needs a phone, email, at least 1 photo and a 50+ character description.",
  },
  {
    name: "Facebook Marketplace, Craigslist", feed: null, cost: "Free",
    how: "No feed for small landlords. Post by hand using the text in the For sale and For rent kits below (or ask Claude to post them in your browser).",
  },
];

function kind(l: Listing) {
  return l.property_type === "mobile_home_community" ? "mobile home" : "home";
}

function checks(l: Listing) {
  const out: string[] = [];
  if (l.photos.length === 0) out.push("No photos — the sites reject it");
  else if (l.photos.length < 5) out.push(`Only ${l.photos.length} photos — add at least 5`);
  if (l.description.length < 50) out.push("Description too short");
  if (!l.zip) out.push("No ZIP code");
  if (l.beds == null) out.push("Bedrooms not set");
  if (!l.sqft) out.push("Square feet not set");
  return out;
}

function saleText(l: Listing, phone: string, company: string) {
  const title = `${l.beds ?? "?"} bed ${l.baths ?? "?"} bath ${kind(l)} for sale — ${money(l.for_sale_price!)} — ${l.city}, ${l.state}`;
  const body = [
    `For sale: ${l.beds} bed / ${l.baths} bath ${kind(l)}${l.sqft ? `, about ${l.sqft} sq ft` : ""}, at ${cleanStreet(l.street, l.unit_number)} #${l.unit_number}, ${l.city}, ${l.state} ${l.zip}.`,
    `Price: ${money(l.for_sale_price!)}.${l.lot_rent ? ` Lot rent: ${money(l.lot_rent)}/mo.` : ""}`,
    `Prefer to rent? It's also available for ${money(l.rent)}/mo.`,
    `Photos and details: ${l.url}`,
    `Call or text ${phone}. ${company}.`,
  ].join("\n\n");
  return { title, body };
}

function rentText(l: Listing, phone: string) {
  const title = `${l.beds ?? "?"} bed ${l.baths ?? "?"} bath ${kind(l)} for rent — ${money(l.rent)}/mo — ${l.city}, ${l.state}`;
  return { title, body: `${l.description}\n\nPhotos and details: ${l.url}\nCall or text ${phone}.` };
}

function Copy({ label, text, rows = 2 }: { label: string; text: string; rows?: number }) {
  return (
    <label className="block text-xs text-slate-500">{label}
      <textarea readOnly rows={rows} className="input mt-1 w-full font-mono text-xs" defaultValue={text} />
    </label>
  );
}

/** Everything for getting the advertised homes onto the rental and for-sale sites. */
export default async function Marketing() {
  await requireStaff();
  const { listings, settings } = await getListings();
  const base = APP_URL();
  const onSites = forListingSites(listings);
  const left = listings.filter((l) => !onSites.includes(l));
  const forSale = onSites.filter((l) => l.for_sale_price);
  const years = new Set(onSites.map((l) => l.year_built).filter(Boolean));
  const issues = onSites.map((l) => ({ l, c: checks(l) })).filter((x) => x.c.length);

  return (
    <div className="space-y-6">
      <h1 className="h1">Marketing</h1>
      <p className="text-sm text-slate-600">
        {onSites.length} homes are advertised. To add or remove one, open the unit and tick or untick <em>Advertise this unit</em>; the feeds update within 15 minutes.
        {left.length > 0 && ` ${left.length} vacant lot${left.length > 1 ? "s are" : " is"} shown only on your own listings page, since the rental sites don't take land.`}
      </p>

      <div className="card space-y-3">
        <div className="h2">1. Send your feed to each site</div>
        <p className="text-sm text-slate-600">Each site approves you once, then pulls these links every few hours. Rent, photos and availability stay in sync with this app.</p>
        <table className="table">
          <thead><tr><th>Site</th><th>Feed link to give them</th><th>How to apply</th><th>Cost</th></tr></thead>
          <tbody>
            {SITES.map((s) => (
              <tr key={s.name}>
                <td className="font-medium">{s.name}</td>
                <td>{s.feed ? <a className="link font-mono text-xs" href={`${base}${s.feed}`}>{base}{s.feed}</a> : "—"}</td>
                <td className="text-sm">{s.how}</td>
                <td className="text-sm">{s.cost}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-xs text-slate-500">Keep Buildium&apos;s syndication on until each site shows your homes from this feed, then turn it off there so nothing is listed twice.</p>
      </div>

      <div className="card space-y-3">
        <div className="h2">2. Fix before applying ({issues.length})</div>
        {issues.length === 0 ? <p className="text-sm text-emerald-700">Every advertised home has what the sites need.</p> : (
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {issues.map(({ l, c }) => <li key={l.id}><Link className="link" href={`/units/${l.id}`}>{l.property_name} #{l.unit_number}</Link>: {c.join("; ")}</li>)}
          </ul>
        )}
        {years.size === 1 && onSites.length > 3 && (
          <p className="text-sm text-amber-700">Every home shows year built {[...years][0]}. If that&apos;s a placeholder, correct it on each unit (or clear it) — the sites display it.</p>
        )}
        {settings.contact_email?.endsWith("@gmail.com") && (
          <p className="text-sm text-amber-700">Listings show {settings.contact_email} as the contact. A company address (for example leasing@amkorholdings.com) looks more trustworthy and some sites prefer it. Change it under Settings → Company &amp; listing settings.</p>
        )}
      </div>

      <div className="card space-y-4">
        <div className="h2">3. For sale ({forSale.length} homes)</div>
        <p className="text-sm text-slate-600">
          The rental feeds can&apos;t list homes for sale. Zillow and Realtor.com take for-sale listings from the MLS (through a licensed agent) or as
          &ldquo;for sale by owner&rdquo; posts entered by hand on zillow.com. For mobile homes, MHVillage.com is the main for-sale site. Facebook Marketplace and
          Craigslist work well too. Copy the title and text below into each site and add the photos from the listing page.
        </p>
        {forSale.map((l) => {
          const t = saleText(l, settings.contact_phone, settings.company_name);
          return (
            <details key={l.id} className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium">{l.property_name} #{l.unit_number} — {money(l.for_sale_price!)}{l.lot_rent ? ` + ${money(l.lot_rent)}/mo lot rent` : ""} · {l.photos.length} photos · <a className="link" href={l.url}>listing page</a></summary>
              <div className="mt-2 space-y-2"><Copy label="Title" text={t.title} rows={1} /><Copy label="Text" text={t.body} rows={7} /></div>
            </details>
          );
        })}
      </div>

      <div className="card space-y-4">
        <div className="h2">4. For rent — posting kit for Facebook Marketplace and Craigslist</div>
        {onSites.map((l) => {
          const t = rentText(l, settings.contact_phone);
          return (
            <details key={l.id} className="rounded-lg border border-slate-200 p-3">
              <summary className="cursor-pointer text-sm font-medium">{l.property_name} #{l.unit_number} — {money(l.rent)}/mo · {l.photos.length} photos · <a className="link" href={l.url}>listing page</a></summary>
              <div className="mt-2 space-y-2"><Copy label="Title" text={t.title} rows={1} /><Copy label="Text" text={t.body} rows={10} /></div>
            </details>
          );
        })}
      </div>
    </div>
  );
}
