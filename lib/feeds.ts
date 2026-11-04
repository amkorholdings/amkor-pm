/**
 * Listing syndication feeds — pure functions over a `Listing[]` so they can be unit-tested.
 *
 *  - zillowFeed(): Zillow Rental Network bulk feed (hotPadsItems 2.1) — Zillow, Trulia, HotPads.
 *    Spec: "Rental Listing Bulk Feed Guide" (files.hotpads.com), single-unit format.
 *  - mitsFeed():   MITS 4.1-style PhysicalProperty feed — Apartments.com network, Zumper and
 *    most other ILS sites accept this. Each site validates during onboarding; adjust then.
 *  - jsonFeed():   plain JSON for AmkorOS agents / Make.
 */

export type ListingPhoto = { url: string; caption?: string | null };

export type Listing = {
  id: string;                 // unit uuid
  property_id: string;
  property_name: string;
  property_type: string;      // mobile_home_community | single_family | multifamily | ...
  kind: string;               // home | lot | apartment | house | other
  unit_number: string;
  street: string;             // unit address if set, else property address
  city: string; state: string; zip: string;
  latitude?: number | null; longitude?: number | null;
  beds?: number | null; baths?: number | null; sqft?: number | null; year_built?: number | null;
  rent: number;               // monthly
  deposit?: number | null;
  for_sale_price?: number | null;
  lot_rent?: number | null;
  available_date?: string | null;   // YYYY-MM-DD
  lease_term?: string | null;       // Zillow: contactForDetails | monthly | "n Months"
  pets_allowed: boolean;
  amenities: string[];              // unit + property amenities (free text)
  accessibility?: string | null;
  description: string;              // final marketing copy (property + unit + footer)
  photos: ListingPhoto[];
  updated_at: string;               // ISO
  url: string;                      // public listing page
};

export type Company = {
  id: string; name: string; website: string; city: string; state: string;
  contact_name: string; contact_email: string; contact_phone: string; apply_url: string;
  logo_url?: string | null;
};

const esc = (s: unknown) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const digits = (s: string) => s.replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
const feedId = (uuid: string) => uuid.replace(/-/g, "");            // Zillow: no dashes/underscores in ids
const noUnderscore = (s: string) => s.replace(/_/g, " ");            // Zillow strips underscores from text
const num = (n: number | null | undefined) => (n == null ? "" : String(n));

/**
 * A clean street line for the listing sites: unit numbers and notes typed into the address ("8364 Cedar St - Unit #1",
 * "231 37th St SW - 231", "522, 17th Street Southwest", "... - VACANT LOT") are taken out, since the unit goes in its
 * own field and the sites reject or duplicate it otherwise.
 */
export function cleanStreet(street: string, unit?: string | null): string {
  let s = (street ?? "").trim();
  s = s.replace(/\s+-\s+.*$/, "");                       // "8364 Cedar St - Unit #1" → "8364 Cedar St"
  s = s.replace(/\s*(#|\b(unit|apt|lot|suite|ste)\b\.?)\s*[\w-]+\s*$/i, ""); // trailing "#1", "Unit 1", "Lot 6"
  s = s.replace(/^(\d+),\s+/, "$1 ");                       // "522, 17th Street" → "522 17th Street"
  if (unit && /^\d+$/.test(unit) && !/^\d/.test(s)) s = `${unit} ${s}`; // street missing its house number
  return s.replace(/\s{2,}/g, " ").trim();
}

/** What the rental listing sites take: homes for rent. Vacant lots stay on our own listings page and JSON feed. */
export const forListingSites = (listings: Listing[]) => listings.filter((l) => l.kind !== "lot");

function fullBaths(b?: number | null) { return b == null ? { full: "", half: "" } : { full: String(Math.floor(b)), half: b % 1 ? "1" : "" }; }

/** Zillow Rental Network bulk feed (hotPadsItems 2.1). */
export function zillowFeed(listings: Listing[], co: Company): string {
  const companyId = feedId(co.id);
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8" ?>',
    '<hotPadsItems version="2.1">',
    `  <Company id="${esc(companyId)}">`,
    `    <name>${esc(co.name)}</name>`,
    `    <website>${esc(co.website)}</website>`,
    `    <city>${esc(co.city)}</city>`,
    `    <state>${esc(co.state)}</state>`,
    ...(co.logo_url ? [`    <CompanyLogo source="${esc(co.logo_url)}" />`] : []),
    "  </Company>",
  ];
  for (const l of forListingSites(listings)) {
    const baths = fullBaths(l.baths);
    const propertyType = l.property_type === "multifamily" ? "DIVIDED" : l.property_type === "condo" ? "CONDO" : "HOUSE";
    lines.push(
      `  <listing id="${esc(feedId(l.id))}" type="RENTAL" companyId="${esc(companyId)}" propertyType="${propertyType}">`,
      `    <name>${esc(noUnderscore(l.kind === "lot" ? `${l.property_name} Lot ${l.unit_number} (bring your own mobile home)` : `${l.property_name} Unit ${l.unit_number}`))}</name>`,
      `    <unit>${esc(noUnderscore(l.unit_number))}</unit>`,
      `    <street hide="false">${esc(noUnderscore(cleanStreet(l.street, l.unit_number)))}</street>`,
      `    <city>${esc(l.city)}</city>`,
      `    <state>${esc(l.state)}</state>`,
      `    <zip>${esc(l.zip)}</zip>`,
      "    <country>US</country>",
      ...(l.latitude != null && l.longitude != null ? [`    <latitude>${l.latitude}</latitude>`, `    <longitude>${l.longitude}</longitude>`] : []),
      `    <lastUpdated>${esc(new Date(l.updated_at).toISOString())}</lastUpdated>`,
      `    <contactName>${esc(co.contact_name)}</contactName>`,
      `    <contactEmail>${esc(co.contact_email)}</contactEmail>`,
      `    <contactPhone>${esc(digits(co.contact_phone))}</contactPhone>`,
      "    <contactMethodPreference>Phone</contactMethodPreference>",
      `    <description>${esc(noUnderscore(l.description))}</description>`,
      `    <leaseTerm>${esc(l.lease_term || "contactForDetails")}</leaseTerm>`,
      `    <website>${esc(l.url)}</website>`,
      "    <isFurnished>false</isFurnished>",
      "    <smokingAllowed>false</smokingAllowed>",
      "    <parking><parkingType>surfaceLot</parkingType></parking>",
      "    <pets>",
      `      <pet><petType>dogs</petType><petSize>small</petSize><allowed>${l.pets_allowed}</allowed></pet>`,
      `      <pet><petType>dogs</petType><petSize>large</petSize><allowed>${l.pets_allowed}</allowed></pet>`,
      `      <pet><petType>cats</petType><allowed>${l.pets_allowed}</allowed></pet>`,
      "    </pets>",
    );
    if (l.deposit && l.deposit > 0) {
      lines.push(
        "    <fees>",
        "      <fee>",
        `        <feeCalculationType value="${l.deposit}" valueType="flatFee" />`,
        "        <feeType>securityDeposit</feeType>",
        "        <feeTimingType>moveIn</feeTimingType>",
        "        <feeRequirementType>mandatory</feeRequirementType>",
        "        <feeRefundableType>refundable</feeRefundableType>",
        "      </fee>",
        "    </fees>",
      );
    }
    if (l.year_built) lines.push(`    <listingTag type="YEAR_BUILT"><tag>${l.year_built}</tag></listingTag>`);
    lines.push(`    <listingTag type="DOGS_ALLOWED"><tag>${l.pets_allowed}</tag></listingTag>`);
    lines.push(`    <listingTag type="AVAILABILITY_URL"><tag>${esc(co.apply_url)}</tag></listingTag>`);
    for (const p of l.photos) {
      lines.push(p.caption
        ? `    <listingPhoto source="${esc(p.url)}"><caption>${esc(p.caption.slice(0, 60))}</caption></listingPhoto>`
        : `    <listingPhoto source="${esc(p.url)}" />`);
    }
    lines.push(
      `    <price>${Math.round(l.rent)}</price>`,
      "    <pricingFrequency>MONTH</pricingFrequency>",
      `    <numBedrooms>${l.kind === "lot" ? 0 : num(l.beds)}</numBedrooms>`,
      `    <numFullBaths>${l.kind === "lot" ? 0 : baths.full}</numFullBaths>`,
      ...(baths.half ? [`    <numHalfBaths>${baths.half}</numHalfBaths>`] : []),
      ...(l.sqft ? [`    <squareFeet>${l.sqft}</squareFeet>`] : []),
      ...(l.available_date ? [`    <dateAvailable>${esc(l.available_date)}</dateAvailable>`] : []),
      "    <providerType>propertyManager</providerType>",
      "  </listing>",
    );
  }
  lines.push("</hotPadsItems>");
  return lines.join("\n") + "\n";
}

/** MITS 4.1-style feed: one <Property> per community, one <Floorplan> + <ILS_Unit> per listed home. */
export function mitsFeed(listings: Listing[], co: Company): string {
  const byProperty = new Map<string, Listing[]>();
  for (const l of forListingSites(listings)) byProperty.set(l.property_id, [...(byProperty.get(l.property_id) ?? []), l]);
  const phone = digits(co.contact_phone);
  const date = (d?: string | null) => {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    return `<VacateDate Year="${y}" Month="${Number(m)}" Day="${Number(day)}" />`;
  };
  const lines: string[] = ['<?xml version="1.0" encoding="UTF-8"?>', '<PhysicalProperty xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'];
  for (const [pid, units] of byProperty) {
    const p = units[0];
    const ilsType = p.property_type === "multifamily" ? "Apartment" : "Single Family House";
    lines.push(
      `  <Property IDValue="${esc(feedId(pid))}" OrganizationName="${esc(co.name)}">`,
      "    <PropertyID>",
      `      <Identification IDType="PropertyID" IDValue="${esc(feedId(pid))}" OrganizationName="${esc(co.name)}" />`,
      `      <MarketingName>${esc(p.property_name)}</MarketingName>`,
      `      <WebSite>${esc(co.website)}</WebSite>`,
      '      <Address AddressType="property">',
      `        <Address1>${esc(cleanStreet(p.street))}</Address1>`,
      `        <City>${esc(p.city)}</City>`,
      `        <State>${esc(p.state)}</State>`,
      `        <PostalCode>${esc(p.zip)}</PostalCode>`,
      "        <Country>US</Country>",
      "      </Address>",
      `      <Phone PhoneType="office"><PhoneNumber>${esc(phone)}</PhoneNumber></Phone>`,
      `      <Email>${esc(co.contact_email)}</Email>`,
      "    </PropertyID>",
      `    <ILS_Identification ILS_IdentificationType="${ilsType}" RentalType="Standard" />`,
      "    <Information>",
      `      <StructureType>${esc(p.property_type === "mobile_home_community" ? "Manufactured Home Community" : ilsType)}</StructureType>`,
      `      <UnitCount>${units.length}</UnitCount>`,
      `      <LongDescription>${esc(p.description)}</LongDescription>`,
      `      <OfficeHour><OpenTime>By appointment</OpenTime></OfficeHour>`,
      "    </Information>",
      "    <Policy>",
      `      <Pet Allowed="${p.pets_allowed}" MaxCount="2"><PetType>Dog</PetType><Comment>${esc(!p.pets_allowed ? "No pets" : p.state === "OR" ? "Pets welcome. No pet fee or pet rent." : "All pets welcome. Pet fee and pet rent apply.")}</Comment></Pet>`,
      `      <Pet Allowed="${p.pets_allowed}" MaxCount="2"><PetType>Cat</PetType></Pet>`,
      "    </Policy>",
    );
    for (const l of units) {
      const id = feedId(l.id);
      const name = `${l.property_name} Unit ${l.unit_number}`;
      lines.push(
        `    <Floorplan IDValue="fp${id}">`,
        `      <Name>${esc(name)}</Name>`,
        `      <UnitCount>1</UnitCount>`,
        `      <UnitsAvailable>1</UnitsAvailable>`,
        `      <Room RoomType="Bedroom"><Count>${num(l.beds)}</Count></Room>`,
        `      <Room RoomType="Bathroom"><Count>${num(l.baths)}</Count></Room>`,
        ...(l.sqft ? [`      <SquareFeet Min="${l.sqft}" Max="${l.sqft}" />`] : []),
        `      <MarketRent Min="${Math.round(l.rent)}" Max="${Math.round(l.rent)}" />`,
        `      <EffectiveRent Min="${Math.round(l.rent)}" Max="${Math.round(l.rent)}" />`,
        ...(l.deposit ? [`      <Deposit DepositType="Security Deposit"><Amount AmountType="Actual"><ValueRange Min="${l.deposit}" Max="${l.deposit}" /></Amount></Deposit>`] : []),
        `      <Comment>${esc(l.description)}</Comment>`,
        `      <Availability>${date(l.available_date)}</Availability>`,
        `      <FloorplanAvailabilityURL>${esc(l.url)}</FloorplanAvailabilityURL>`,
        ...l.amenities.map((a) => `      <Amenity AmenityType="Other"><Description>${esc(a)}</Description></Amenity>`),
        ...l.photos.map((ph, i) => `      <File><FileType>Photo</FileType><Description>${esc(ph.caption ?? name)}</Description><Src>${esc(ph.url)}</Src><Rank>${i + 1}</Rank></File>`),
        "    </Floorplan>",
        `    <ILS_Unit IDValue="u${id}">`,
        "      <Units>",
        "        <Unit>",
        `          <MarketingName>${esc(l.unit_number)}</MarketingName>`,
        `          <UnitBedrooms>${num(l.beds)}</UnitBedrooms>`,
        `          <UnitBathrooms>${num(l.baths)}</UnitBathrooms>`,
        ...(l.sqft ? [`          <MinSquareFeet>${l.sqft}</MinSquareFeet>`, `          <MaxSquareFeet>${l.sqft}</MaxSquareFeet>`] : []),
        `          <UnitRent>${Math.round(l.rent)}</UnitRent>`,
        `          <MarketRent>${Math.round(l.rent)}</MarketRent>`,
        "          <UnitEconomicStatus>residential</UnitEconomicStatus>",
        "          <UnitLeasedStatus>available</UnitLeasedStatus>",
        `          <FloorplanName>${esc(name)}</FloorplanName>`,
        '          <Address AddressType="unit">',
        `            <Address1>${esc(cleanStreet(l.street, l.unit_number))}</Address1>`,
        `            <City>${esc(l.city)}</City>`,
        `            <State>${esc(l.state)}</State>`,
        `            <PostalCode>${esc(l.zip)}</PostalCode>`,
        "          </Address>",
        "        </Unit>",
        "      </Units>",
        `      <Availability>${date(l.available_date)}</Availability>`,
        "    </ILS_Unit>",
      );
    }
    lines.push("  </Property>");
  }
  lines.push("</PhysicalProperty>");
  return lines.join("\n") + "\n";
}

/** JSON for agents and automations. */
export function jsonFeed(listings: Listing[], co: Company) {
  return {
    generated_at: new Date().toISOString(),
    company: { name: co.name, phone: co.contact_phone, email: co.contact_email, website: co.website, apply_url: co.apply_url },
    count: listings.length,
    listings: listings.map((l) => ({
      id: l.id, property: l.property_name, unit: l.unit_number, kind: l.kind,
      address: `${l.street}${l.unit_number ? ` #${l.unit_number}` : ""}, ${l.city}, ${l.state} ${l.zip}`,
      beds: l.beds, baths: l.baths, sqft: l.sqft, year_built: l.year_built,
      rent: l.rent, deposit: l.deposit, move_in_total: l.deposit != null ? l.rent + l.deposit : null,
      for_sale_price: l.for_sale_price, lot_rent: l.lot_rent,
      available_date: l.available_date, lease_term: l.lease_term, pets_allowed: l.pets_allowed,
      amenities: l.amenities, accessibility: l.accessibility, description: l.description,
      photos: l.photos.map((p) => p.url), url: l.url, updated_at: l.updated_at,
    })),
  };
}
