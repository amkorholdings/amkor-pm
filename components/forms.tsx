import { saveProperty, saveUnit, saveTenant } from "@/app/(app)/actions";
import { Field } from "./ui";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function PropertyForm({ p }: { p?: any }) {
  return (
    <form action={saveProperty} className="grid gap-3 sm:grid-cols-2">
      {p && <input type="hidden" name="id" value={p.id} />}
      <Field label="Name" className="sm:col-span-2"><input name="name" className="input" defaultValue={p?.name} required /></Field>
      <Field label="Type">
        <select name="property_type" className="input" defaultValue={p?.property_type ?? "mobile_home_community"}>
          <option value="mobile_home_community">Mobile home community</option>
          <option value="single_family">Single family</option>
          <option value="multifamily">Multifamily</option>
          <option value="commercial">Commercial</option>
          <option value="other">Other</option>
        </select>
      </Field>
      <Field label="Street address"><input name="address_line1" className="input" defaultValue={p?.address_line1} /></Field>
      <Field label="City"><input name="city" className="input" defaultValue={p?.city} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="State"><input name="state" className="input" defaultValue={p?.state ?? "NC"} /></Field>
        <Field label="ZIP"><input name="zip" className="input" defaultValue={p?.zip} /></Field>
      </div>
      <Field label="Shared listing description" className="sm:col-span-2"><textarea name="description" rows={3} className="input" defaultValue={p?.description} /></Field>
      <Field label="Internal notes" className="sm:col-span-2"><textarea name="notes" rows={2} className="input" defaultValue={p?.notes} /></Field>
      <div><button className="btn">{p ? "Save property" : "Add property"}</button></div>
    </form>
  );
}

export function UnitForm({ propertyId, u }: { propertyId: string; u?: any }) {
  return (
    <form action={saveUnit} className="grid gap-3 sm:grid-cols-4">
      {u && <input type="hidden" name="id" value={u.id} />}
      <input type="hidden" name="property_id" value={propertyId} />
      <Field label="Unit #"><input name="unit_number" className="input" defaultValue={u?.unit_number} required /></Field>
      <Field label="Kind">
        <select name="kind" className="input" defaultValue={u?.kind ?? "home"}>
          <option value="home">Mobile home</option><option value="lot">Lot only (tenant-owned home)</option><option value="apartment">Apartment</option><option value="house">House</option><option value="other">Other</option>
        </select>
      </Field>
      <Field label="Status">
        <select name="status" className="input" defaultValue={u?.status ?? "vacant"}>
          {["vacant", "occupied", "rehab", "off_market", "sold"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
        </select>
      </Field>
      <Field label="Beds"><input name="beds" type="number" step="0.5" className="input" defaultValue={u?.beds} /></Field>
      <Field label="Baths"><input name="baths" type="number" step="0.5" className="input" defaultValue={u?.baths} /></Field>
      <Field label="Market rent"><input name="market_rent" type="number" step="0.01" className="input" defaultValue={u?.market_rent} /></Field>
      <Field label="Deposit"><input name="deposit" type="number" step="0.01" className="input" defaultValue={u?.deposit} /></Field>
      <Field label="Sq ft"><input name="sqft" type="number" className="input" defaultValue={u?.sqft} /></Field>
      <Field label="Year built"><input name="year_built" type="number" className="input" defaultValue={u?.year_built} /></Field>
      <Field label="For-sale price"><input name="for_sale_price" type="number" step="0.01" className="input" defaultValue={u?.for_sale_price} /></Field>
      <Field label="Lot rent (if sold)"><input name="lot_rent" type="number" step="0.01" className="input" defaultValue={u?.lot_rent} /></Field>
      <Field label="Street address (if different)" className="sm:col-span-2"><input name="address_line1" className="input" defaultValue={u?.address_line1} /></Field>
      <Field label="Unit listing description" className="sm:col-span-4"><textarea name="description" rows={3} className="input" defaultValue={u?.description} /></Field>
      <Field label="Accessibility" className="sm:col-span-4"><input name="accessibility" className="input" defaultValue={u?.accessibility} placeholder="e.g. ramp, wheelchair accessible" /></Field>
      <div className="sm:col-span-4 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3">
        <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-emerald-800">Listing</div>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="listed" defaultChecked={!!u?.listed} /> Advertise this unit</label>
          <Field label="Available date"><input name="available_date" type="date" className="input" defaultValue={u?.available_date ?? ""} /></Field>
          <Field label="Lease term"><input name="lease_term" className="input" defaultValue={u?.lease_term ?? ""} placeholder="12 Months / monthly" /></Field>
          <Field label="Pets">
            <select name="pets_allowed" className="input" defaultValue={u?.pets_allowed === false ? "no" : "yes"}>
              <option value="yes">Pets welcome</option><option value="no">No pets</option>
            </select>
          </Field>
          <Field label="Amenities (comma separated)" className="sm:col-span-4"><input name="amenities" className="input" defaultValue={(u?.amenities ?? []).join(", ")} placeholder="Central heat, Washer/dryer hookups, Grassy lot" /></Field>
        </div>
        <p className="mt-2 text-xs text-slate-500">Advertised units appear on the public listings page and in the Zillow and MITS feeds while their status is vacant or rehab. Set a market rent and add photos first.</p>
      </div>
      <div><button className="btn">{u ? "Save unit" : "Add unit"}</button></div>
    </form>
  );
}

export function TenantForm({ t }: { t?: any }) {
  return (
    <form action={saveTenant} className="grid gap-3 sm:grid-cols-2">
      {t && <input type="hidden" name="id" value={t.id} />}
      <Field label="First name"><input name="first_name" className="input" defaultValue={t?.first_name} required /></Field>
      <Field label="Last name"><input name="last_name" className="input" defaultValue={t?.last_name} /></Field>
      <Field label="Phone"><input name="phone" className="input" defaultValue={t?.phone} /></Field>
      <Field label="Email"><input name="email" type="email" className="input" defaultValue={t?.email} /></Field>
      <Field label="Alt phone"><input name="alt_phone" className="input" defaultValue={t?.alt_phone} /></Field>
      <Field label="Preferred language">
        <select name="preferred_language" className="input" defaultValue={t?.preferred_language ?? "en"}>
          <option value="en">English</option><option value="es">Spanish</option><option value="other">Other</option>
        </select>
      </Field>
      <Field label="Notes" className="sm:col-span-2"><textarea name="notes" rows={2} className="input" defaultValue={t?.notes} /></Field>
      <div><button className="btn">{t ? "Save tenant" : "Add tenant"}</button></div>
    </form>
  );
}
