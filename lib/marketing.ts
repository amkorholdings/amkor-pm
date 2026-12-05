import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Listing } from "./feeds";
import { APP_URL } from "./listings";

export const CHANNELS = ["facebook", "craigslist", "nextdoor", "zillow_manual", "other"] as const;
export type Channel = (typeof CHANNELS)[number];
export const CHANNEL_LABEL: Record<string, string> = {
  facebook: "Facebook", craigslist: "Craigslist", nextdoor: "Nextdoor", zillow_manual: "Zillow (manual)", other: "Other",
};
export const DEFAULT_RENEW_DAYS: Record<string, number> = { facebook: 7, craigslist: 7, nextdoor: 7, zillow_manual: 30, other: 7 };

const DEFAULT_PHONE = "(704) 228-2540";

type KitSettings = { contact_phone?: string | null };

export type Kit = {
  title: string; price: number; priceText: string; category: string; propertyType: string;
  bedrooms: string; bathrooms: string; sqft: string; description: string; location: string;
  availableDate: string; photoUrls: string[];
};
export type CraigslistKit = Kit & { postalCode: string; city: string; street: string; housingType: string; petsOk: string };

const money = (n: number) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const cut = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…");

export function phoneText(s: KitSettings): string {
  const d = (s.contact_phone ?? "").replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : DEFAULT_PHONE;
}
const listingsUrl = () => `${APP_URL()}/listings`;
const num = (n: number | null | undefined) => (n == null ? "" : String(n));
const location = (l: Listing) => [l.street, l.city, `${l.state} ${l.zip}`.trim()].filter(Boolean).join(", ");

function shortTitle(l: Listing): string {
  const rent = `${money(l.rent)}/mo`;
  if (l.kind === "lot") return `Mobile home lot for rent — ${rent}`;
  const bb = [l.beds != null ? `${l.beds} bed` : null, l.baths != null ? `${l.baths} bath` : null].filter(Boolean).join(" / ");
  return [bb ? `${bb} mobile home` : "Mobile home for rent", l.city, rent].filter(Boolean).join(" — ");
}

/** Facebook Marketplace rental kit. The description is the shared listing copy from lib/listings.ts. */
export function facebookKit(l: Listing, settings: KitSettings): Kit {
  const phone = phoneText(settings);
  return {
    title: cut(shortTitle(l), 100), price: l.rent, priceText: money(l.rent), category: "Rentals",
    propertyType: l.kind === "lot" ? "Land / lot" : "Mobile home",
    bedrooms: l.kind === "lot" ? "" : num(l.beds), bathrooms: l.kind === "lot" ? "" : num(l.baths), sqft: num(l.sqft),
    description: `Text or call ${phone}. Hablo Español.\n\n${l.description}\n\nText or call ${phone}. Hablo Español. See all homes: ${listingsUrl()}`,
    location: location(l), availableDate: l.available_date ?? "Available now",
    photoUrls: l.photos.map((p) => p.url),
  };
}

/** Craigslist housing-for-rent kit: plain text, blank-line separated, with "Details:" lines. */
export function craigslistKit(l: Listing, settings: KitSettings): CraigslistKit {
  const phone = phoneText(settings);
  const lot = l.kind === "lot";
  const find = (re: RegExp) => l.amenities.find((a) => re.test(a));
  const laundry = find(/washer|dryer|laundry|w\/d/i);
  const parking = find(/parking|driveway|garage|carport/i);
  const details = [
    `Rent: ${money(l.rent)}/mo`,
    l.deposit != null ? `Security deposit: ${money(l.deposit)}` : null,
    !lot && l.beds != null ? `Bedrooms: ${l.beds}` : null,
    !lot && l.baths != null ? `Bathrooms: ${l.baths}` : null,
    l.sqft ? `Square feet: ${l.sqft}` : null,
    `Housing type: manufactured`,
    `Pets: ${l.pets_allowed ? "ok" : "not allowed"}`,
    laundry ? `Laundry: ${laundry}` : null,
    parking ? `Parking: ${parking}` : null,
    `Available: ${l.available_date ?? "now"}`,
  ].filter(Boolean).join("\n");
  const description = [`Text or call ${phone}. Hablo Español.`, l.description, `Details:\n${details}`, `Text or call ${phone}. See all homes: ${listingsUrl()}`]
    .map((x) => x.replace(/\r/g, "").trim()).filter(Boolean).join("\n\n");
  return {
    title: cut(shortTitle(l), 70), price: l.rent, priceText: money(l.rent), category: "housing offered — apartments / housing for rent",
    propertyType: "manufactured", bedrooms: lot ? "" : num(l.beds), bathrooms: lot ? "" : num(l.baths), sqft: num(l.sqft),
    description, location: location(l), availableDate: l.available_date ?? "Available now", photoUrls: l.photos.map((p) => p.url),
    postalCode: l.zip, city: l.city, street: l.street, housingType: "manufactured", petsOk: l.pets_allowed ? "yes" : "no",
  };
}

const HICKORY = /hickory|hildebran|connelly springs|longview|granite falls|valdese|morganton|lenoir|newton|conover/i;
/** Which Craigslist site to post on, by the property's city. */
export function craigslistSite(city: string): { name: string; url: string } {
  if (HICKORY.test(city)) return { name: "Hickory", url: "https://hickory.craigslist.org/" };
  return { name: "Charlotte", url: "https://charlotte.craigslist.org/" };
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export type RenewalRow = {
  id: string; unit_id: string; channel: string; external_url: string | null; posted_at: string; next_renew_on: string | null;
  renew_every_days: number; unit_number: string | null; property_name: string | null;
};

/** Active posts whose renewal date has arrived (next_renew_on <= asOf). Returns [] if the table doesn't exist yet. */
export async function renewalsDue(sb: SupabaseClient, asOf: string): Promise<RenewalRow[]> {
  const { data, error } = await sb.from("listing_posts")
    .select("id, unit_id, channel, external_url, posted_at, next_renew_on, renew_every_days, units(unit_number, properties(name))")
    .eq("status", "active").not("next_renew_on", "is", null).lte("next_renew_on", asOf).order("next_renew_on");
  if (error) return [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data as any[] ?? []).map((r) => ({
    id: r.id, unit_id: r.unit_id, channel: r.channel, external_url: r.external_url, posted_at: r.posted_at,
    next_renew_on: r.next_renew_on, renew_every_days: r.renew_every_days,
    unit_number: r.units?.unit_number ?? null, property_name: r.units?.properties?.name ?? null,
  }));
}
