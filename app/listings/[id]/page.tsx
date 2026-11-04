import Link from "next/link";
import { notFound } from "next/navigation";
import { getListings } from "@/lib/listings";
import { price as money, date } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function ListingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { listings, settings } = await getListings(id);
  const l = listings[0];
  if (!l) notFound();
  const phone = settings.contact_phone.replace(/\D/g, "");
  return (
    <div className="space-y-6">
      <Link href="/listings" className="link text-sm">← All available homes</Link>
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          {l.photos.length > 0 ? (
            <div className="grid grid-cols-2 gap-2">
              {l.photos.map((p, i) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.url} src={p.url} alt={p.caption ?? ""} className={`w-full rounded-lg object-cover ${i === 0 ? "col-span-2 aspect-[16/10]" : "aspect-[4/3]"}`} />
              ))}
            </div>
          ) : <div className="flex aspect-[16/10] items-center justify-center rounded-lg bg-slate-100 text-slate-400">Photos coming soon</div>}
          <div>
            <h1 className="h1">{l.property_name} {l.kind === "lot" ? `Lot ${l.unit_number} — mobile home lot` : `#${l.unit_number}`}</h1>
            <div className="text-slate-600">{l.street}{l.unit_number ? ` #${l.unit_number}` : ""}, {l.city}, {l.state} {l.zip}</div>
          </div>
          <div className="whitespace-pre-line text-slate-700">{l.description}</div>
          {l.amenities.length > 0 && (
            <div>
              <div className="h2">Features</div>
              <ul className="grid grid-cols-2 gap-1 text-sm text-slate-700">{l.amenities.map((a) => <li key={a}>• {a}</li>)}</ul>
            </div>
          )}
        </div>
        <aside className="card h-fit space-y-3 lg:sticky lg:top-4">
          <div className="text-3xl font-semibold text-slate-900">{money(l.rent)}<span className="text-base font-normal text-slate-500">/mo</span></div>
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
            {l.kind === "lot" ? <><dt className="text-slate-500">Type</dt><dd>Lot for your own mobile home</dd></> : <><dt className="text-slate-500">Bed / bath</dt><dd>{l.beds ?? "?"} / {l.baths ?? "?"}</dd></>}
            {l.sqft && <><dt className="text-slate-500">Size</dt><dd>{l.sqft} sq ft</dd></>}
            {l.deposit != null && <><dt className="text-slate-500">Deposit</dt><dd>{money(l.deposit)}</dd></>}
            {l.deposit != null && <><dt className="text-slate-500">Move-in total</dt><dd>{money(l.rent + l.deposit)}</dd></>}
            <dt className="text-slate-500">Available</dt><dd>{l.available_date ? date(l.available_date) : "Now"}</dd>
            <dt className="text-slate-500">Lease</dt><dd>{l.lease_term === "contactForDetails" ? "Ask us" : l.lease_term}</dd>
            <dt className="text-slate-500">Pets</dt><dd>{l.pets_allowed ? "Welcome" : "No"}</dd>
            {l.year_built && <><dt className="text-slate-500">Year built</dt><dd>{l.year_built}</dd></>}
          </dl>
          {l.for_sale_price && <div className="rounded-lg bg-slate-50 p-2 text-sm">Also for sale: <b>{money(l.for_sale_price)}</b>{l.lot_rent ? ` + ${money(l.lot_rent)}/mo lot rent` : ""}</div>}
          <a href={settings.apply_url} target="_blank" rel="noopener" className="btn w-full justify-center">Apply now</a>
          {settings.income_form_url && <a href={settings.income_form_url} target="_blank" rel="noopener" className="btn-ghost w-full justify-center">Start income verification</a>}
          {phone && <a href={`tel:${phone}`} className="btn-ghost w-full justify-center">Call or text {settings.contact_phone}</a>}
          <p className="text-xs text-slate-500">Self-guided showings after income and ID verification. Equal Housing Opportunity.</p>
        </aside>
      </div>
    </div>
  );
}
