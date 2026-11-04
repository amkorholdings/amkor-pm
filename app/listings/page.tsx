import Link from "next/link";
import { getListings } from "@/lib/listings";
import { price as money, date } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Available homes — Amkor Holdings" };

export default async function Listings() {
  const { listings, settings } = await getListings();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Available homes</h1>
        <p className="text-sm text-slate-600">{listings.length} home{listings.length === 1 ? "" : "s"} available · {settings.listing_footer}</p>
      </div>
      {listings.length === 0 && <div className="card text-slate-600">Nothing is available right now — check back soon or call us.</div>}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {listings.map((l) => (
          <Link key={l.id} href={`/listings/${l.id}`} className="card overflow-hidden p-0 transition hover:shadow-md">
            {l.photos[0]
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={l.photos[0].url} alt="" className="aspect-[4/3] w-full object-cover" />
              : <div className="flex aspect-[4/3] items-center justify-center bg-slate-100 text-sm text-slate-400">Photos coming soon</div>}
            <div className="space-y-1 p-4">
              <div className="text-xl font-semibold text-slate-900">{money(l.rent)}<span className="text-sm font-normal text-slate-500">/mo</span></div>
              <div className="text-sm">{l.kind === "lot" ? `Mobile home lot${l.sqft ? ` · ${l.sqft.toLocaleString()} sq ft` : ""} · bring your own home` : `${l.beds ?? "?"} bd · ${l.baths ?? "?"} ba${l.sqft ? ` · ${l.sqft} sq ft` : ""}`}</div>
              <div className="text-sm text-slate-600">{l.property_name} {l.kind === "lot" ? "Lot" : "#"}{l.kind === "lot" ? ` ${l.unit_number}` : l.unit_number} · {l.city}, {l.state}</div>
              <div className="text-xs text-emerald-700">{l.available_date ? `Available ${date(l.available_date)}` : "Available now"}</div>
              {l.for_sale_price && <div className="text-xs text-slate-500">Or buy for {money(l.for_sale_price)}{l.lot_rent ? ` + ${money(l.lot_rent)}/mo lot rent` : ""}</div>}
            </div>
          </Link>
        ))}
      </div>
    </div>
  );
}
