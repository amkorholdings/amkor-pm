import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 120;
const cors = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "authorization, content-type" };
export async function OPTIONS() { return new Response(null, { status: 204, headers: cors }); }

type Listing = {
  UnitId: number; PropertyId: number; IsListed: boolean; Available?: string | null; ListingRent?: number; SecurityDeposit?: number;
  LeaseTerms?: string; UnitDescription?: string; PropertyDescription?: string; UnitFeatures?: string[]; PropertyFeatures?: string[];
  IncludeInRent?: string[]; ContactPhone?: string; ContactEmail?: string; YearBuilt?: number;
};

/** POST {listings: Listing[]} — marks units as advertised with Buildium's listing details. Bearer IMPORT_TOKEN. */
export async function POST(req: Request) {
  const token = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  if (!process.env.IMPORT_TOKEN || token !== process.env.IMPORT_TOKEN) return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: cors });
  const body = await req.json().catch(() => null);
  const listings: Listing[] = body?.listings ?? [];
  const db = supabaseAdmin();
  let updated = 0; const missing: number[] = [];
  const propFeatures = new Map<number, string[]>();
  for (const l of listings) {
    const { data: u } = await db.from("units").select("id, property_id").eq("buildium_id", String(l.UnitId)).maybeSingle();
    if (!u) { missing.push(l.UnitId); continue; }
    const amenities = [...new Set([...(l.UnitFeatures ?? []), ...(l.IncludeInRent ?? []).map((x) => `${x} included`)])];
    const pets = (l.UnitFeatures ?? []).some((f) => /pet|dog|cat/i.test(f));
    const { error } = await db.from("units").update({
      listed: !!l.IsListed, available_date: l.Available ?? null, market_rent: l.ListingRent ?? undefined, deposit: l.SecurityDeposit ?? undefined,
      lease_term: l.LeaseTerms?.trim() || null, description: l.UnitDescription?.trim() || undefined, amenities, pets_allowed: pets || true,
      year_built: l.YearBuilt ?? undefined,
    }).eq("id", u.id);
    if (error) return NextResponse.json({ error: error.message, unit: l.UnitId }, { status: 500, headers: cors });
    updated++;
    if (l.PropertyFeatures?.length) propFeatures.set(l.PropertyId, l.PropertyFeatures);
  }
  for (const [pid, feats] of propFeatures) await db.from("properties").update({ amenities: feats }).eq("buildium_id", String(pid));
  // Contact details for listings, if not set yet
  const c = listings.find((l) => l.ContactPhone || l.ContactEmail);
  if (c) {
    const { data: s } = await db.from("settings").select("contact_phone, contact_email").eq("id", 1).single();
    await db.from("settings").update({
      contact_phone: s?.contact_phone || (c.ContactPhone ?? "").replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3"),
      contact_email: s?.contact_email || c.ContactEmail || "",
    }).eq("id", 1);
  }
  return NextResponse.json({ updated, missing }, { headers: cors });
}
