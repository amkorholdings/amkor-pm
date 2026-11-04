// Builds both XML feeds from sample data and checks they are well-formed XML with the required Zillow fields.
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { zillowFeed, mitsFeed, jsonFeed, type Listing, type Company } from "../lib/feeds";

const co: Company = { id: "amkorholdings", name: "Amkor Holdings, LLC", website: "https://amkorholdings.com", city: "Charlotte", state: "NC",
  contact_name: "Leasing", contact_email: "leasing@example.com", contact_phone: "(704) 228-2540", apply_url: "https://rentbutter.com/apply/amkorholdings" };
const sample: Listing[] = [{
  id: "8d0f3b7e-1c4a-4a0f-9f1e-0a1b2c3d4e5f", property_id: "11111111-2222-3333-4444-555555555555", property_name: "Cedar Street MHC",
  property_type: "mobile_home_community", kind: "home", unit_number: "1", street: "8364 Cedar St", city: "Connelly Springs", state: "NC", zip: "28612",
  beds: 2, baths: 1, sqft: 800, year_built: 1998, rent: 975, deposit: 1950, available_date: "2026-11-01", lease_term: "12 Months", pets_allowed: true,
  amenities: ["Central heat", "Private paved drive"], accessibility: null,
  description: "Cozy 2 bed / 1 bath home & more. Hablo Español. <no html>", photos: [{ url: "https://x.supabase.co/storage/v1/object/public/listing-photos/a/1.jpg", caption: "Front" }, { url: "https://x.supabase.co/storage/v1/object/public/listing-photos/a/2.jpg" }],
  updated_at: "2026-10-25T12:00:00.000Z", url: "https://portal.amkorholdings.com/listings/8d0f3b7e-1c4a-4a0f-9f1e-0a1b2c3d4e5f",
}, {
  id: "9d0f3b7e-1c4a-4a0f-9f1e-0a1b2c3d4e60", property_id: "11111111-2222-3333-4444-555555555555", property_name: "Cedar Street MHC",
  property_type: "mobile_home_community", kind: "home", unit_number: "13", street: "8364 Cedar St", city: "Connelly Springs", state: "NC", zip: "28612",
  beds: 2, baths: 2, sqft: null, year_built: null, rent: 1050, deposit: null, available_date: null, lease_term: null, pets_allowed: true,
  amenities: [], accessibility: "Ramp, wheelchair accessible", description: "Accessible home", photos: [],
  updated_at: "2026-10-25T12:00:00.000Z", url: "https://portal.amkorholdings.com/listings/9d0f3b7e-1c4a-4a0f-9f1e-0a1b2c3d4e60",
}];

let ok = true;
const fail = (m: string) => { ok = false; console.error("FAIL:", m); };

const z = zillowFeed(sample, co);
const zv = XMLValidator.validate(z);
if (zv !== true) fail(`zillow not well-formed: ${JSON.stringify(zv)}`);
const zp = new XMLParser({ ignoreAttributes: false }).parse(z);
if (zp.hotPadsItems["@_version"] !== "2.1") fail("zillow version");
const ls = [].concat(zp.hotPadsItems.listing);
if (ls.length !== 2) fail("zillow listing count");
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const l0: any = ls[0];
for (const k of ["street", "city", "state", "zip", "lastUpdated", "contactEmail", "contactPhone", "price", "numBedrooms", "numFullBaths"]) if (l0[k] == null) fail(`zillow missing ${k}`);
if (String(l0["@_id"]).includes("-")) fail("zillow id has dashes");
if (l0.contactPhone !== 7042282540) fail(`zillow phone not digits: ${l0.contactPhone}`);
if (l0["@_propertyType"] !== "HOUSE") fail("propertyType");
if (!/&amp;/.test(z) || /<no html>/.test(z)) fail("escaping");
if (![].concat(l0.listingPhoto).length) fail("photos");
if (l0.fees.fee.feeType !== "securityDeposit") fail("deposit fee");

const m = mitsFeed(sample, co);
const mv = XMLValidator.validate(m);
if (mv !== true) fail(`mits not well-formed: ${JSON.stringify(mv)}`);
const mp = new XMLParser({ ignoreAttributes: false }).parse(m);
const prop = mp.PhysicalProperty.Property;
if (!prop || [].concat(prop.Floorplan).length !== 2 || [].concat(prop.ILS_Unit).length !== 2) fail("mits structure");
if (prop.PropertyID.Phone.PhoneNumber !== 7042282540) fail("mits phone");

const j = jsonFeed(sample, co);
if (j.count !== 2 || j.listings[0].move_in_total !== 2925 || j.listings[1].move_in_total !== null) fail("json feed");

import { cleanStreet, forListingSites } from "../lib/feeds";
const streets: [string, string, string][] = [
  ["8364 Cedar St - Unit #1", "1", "8364 Cedar St"], ["231 37th St SW - 231", "231", "231 37th St SW"],
  ["522, 17th Street Southwest", "522", "522 17th Street Southwest"], ["8364 Cedar St - Lot #6 - VACANT LOT", "6", "8364 Cedar St"],
  ["4648 NE 105th Ave", "4648", "4648 NE 105th Ave"], ["Christ Cornerstone Way - 102", "102", "102 Christ Cornerstone Way"],
  ["100 Main St #4", "4", "100 Main St"],
];
for (const [inp, unit, want] of streets) if (cleanStreet(inp, unit) !== want) fail(`cleanStreet(${inp}) = ${cleanStreet(inp, unit)}, want ${want}`);
if (forListingSites([{ kind: "lot" }, { kind: "home" }] as never).length !== 1) fail("lots should be left out of the listing sites");
console.log(ok ? "FEED TESTS PASSED" : "FEED TESTS FAILED");
if (process.argv.includes("--print")) { console.log(z); console.log(m); }
process.exit(ok ? 0 : 1);
