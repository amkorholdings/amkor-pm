import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import type { Company, Listing } from "./feeds";

export const APP_URL = () => (process.env.NEXT_PUBLIC_APP_URL ?? "https://portal.amkorholdings.com").replace(/\/$/, "");

type SettingsRow = {
  company_name: string; company_city: string; company_state: string; website: string; contact_name: string;
  contact_email: string; contact_phone: string; apply_url: string; income_form_url: string; listing_footer: string;
  default_lease_term: string; pets_note: string;
};

export async function getSettings(): Promise<SettingsRow> {
  const { data } = await supabaseAdmin().from("settings").select("*").eq("id", 1).single();
  return data as SettingsRow;
}

export function companyFromSettings(s: SettingsRow): Company {
  return {
    id: "amkorholdings", name: s.company_name, website: s.website, city: s.company_city, state: s.company_state,
    contact_name: s.contact_name, contact_email: s.contact_email, contact_phone: s.contact_phone, apply_url: s.apply_url,
  };
}

const dollars = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(/,/g, "")) : null);
/**
 * The sale price and lot rent, from the unit's fields, or else from its marketing copy ("or buy it for $35,000 +
 * $500/mo lot rent", "$30,000 + $500/mo lot rent"), so homes priced only in the description still show as for sale.
 */
export function salePriceFrom(field: number | null, description: string): { sale: number | null; lot: number | null } {
  const d = description ?? "";
  const sale = field ?? dollars(d.match(/\bbuy (?:it |this home )?for \$([\d,]{4,})/i)) ?? dollars(d.match(/\$([\d,]{4,})\s*\+\s*\$[\d,]+\s*\/\s*mo\.? lot rent/i));
  const lot = dollars(d.match(/\+\s*\$([\d,]+)\s*\/\s*mo\.? lot rent/i));
  return { sale: sale && sale >= 1000 ? sale : null, lot };
}

/** Every unit marked "listed" that isn't occupied, with photos, as feed-ready listings. */
export async function getListings(unitId?: string): Promise<{ listings: Listing[]; settings: SettingsRow }> {
  const db = supabaseAdmin();
  const settings = await getSettings();
  let q = db.from("units")
    .select("id, kind, unit_number, address_line1, beds, baths, sqft, year_built, market_rent, deposit, status, for_sale_price, lot_rent, description, accessibility, available_date, lease_term, pets_allowed, amenities, latitude, longitude, listing_updated_at, properties(id, name, property_type, address_line1, city, state, zip, description, amenities), unit_photos(url, caption, sort_order)")
    .eq("listed", true).in("status", ["vacant", "rehab"]).not("market_rent", "is", null);
  if (unitId) q = q.eq("id", unitId);
  const { data, error } = await q;
  if (error) throw error;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const listings: Listing[] = (data as any[] ?? []).map((u) => {
    const p = u.properties;
    // A unit description written as complete marketing copy (it carries its own MOVE-IN MONEY / UTILITIES / PETS
    // sections) is used as-is; otherwise the copy is assembled from property + unit + company notes.
    const complete = /MOVE-IN MONEY:/.test(u.description ?? "");
    const parts = (complete
      ? [u.description, u.accessibility ? `Accessibility: ${u.accessibility}.` : null]
      : [p.description, u.description, settings.pets_note, u.accessibility ? `Accessibility: ${u.accessibility}.` : null, settings.listing_footer])
      .map((x: string | null) => (x ?? "").trim()).filter(Boolean);
    return {
      id: u.id, kind: u.kind ?? "home", property_id: p.id, property_name: p.name, property_type: p.property_type, unit_number: u.unit_number,
      street: u.address_line1 || p.address_line1 || "", city: p.city ?? "", state: p.state ?? "", zip: p.zip ?? "",
      latitude: u.latitude, longitude: u.longitude,
      beds: u.beds, baths: u.baths, sqft: u.sqft, year_built: u.year_built,
      rent: Number(u.market_rent), deposit: u.deposit == null ? null : Number(u.deposit),
      ...(() => {
        const f = salePriceFrom(u.for_sale_price == null ? null : Number(u.for_sale_price), u.description ?? "");
        return { for_sale_price: u.kind === "lot" ? null : f.sale, lot_rent: u.lot_rent == null ? f.lot : Number(u.lot_rent) };
      })(),
      available_date: u.available_date && u.available_date > new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" }) ? u.available_date : null, lease_term: u.lease_term || settings.default_lease_term, pets_allowed: u.pets_allowed,
      amenities: [...(u.amenities ?? []), ...(p.amenities ?? [])], accessibility: u.accessibility,
      description: parts.join("\n\n"),
      photos: [...(u.unit_photos ?? [])].sort((a, b) => a.sort_order - b.sort_order).map((ph) => ({ url: ph.url, caption: ph.caption })),
      updated_at: u.listing_updated_at, url: `${APP_URL()}/listings/${u.id}`,
    };
  });
  const natural = new Intl.Collator("en", { numeric: true });
  listings.sort((a, b) => natural.compare(a.property_name, b.property_name) || natural.compare(a.unit_number, b.unit_number));
  return { listings, settings };
}
