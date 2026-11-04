#!/usr/bin/env python3
"""Builds FAQ-first listing descriptions (<= ~2,000 chars so syndicates don't truncate them)
and prints SQL UPDATEs for amkor-pm. Edit the per-unit facts below, run, paste the SQL."""
import json, sys

PHONE = "(704) 228-2540"

UTIL = {
    "17th Street MHC": "You pay electric (Duke Energy) and City of Hickory water/sewer. Trash is included.",
    "37th St Duplex": "You pay electric (Duke Energy). Trash is included. Ask us about water/sewer.",
    "Cedar Street MHC": "You pay electric (Duke Energy), water (Icard Water) and sewer (Burke County, a separate application). Trash and the dumpster are included.",
    "Christ Cornerstone MHC": "Electric (Energy United) is your only bill. Water, septic and trash are included.",
    "Highway 70 MHC": "Electric (Duke Energy) is your only bill. Water, septic and trash are included.",
    "Homestead MHC": "You pay electric (Duke Energy) and City of Gastonia water. Septic is included.",
    "Liberty Church MHC": "You pay electric (Duke Energy) and submetered water, about $10 to $20 a month on your rent statement. Septic and trash are included.",
}

AREA = {
    "17th Street MHC": "Quiet mobile home community on 17th St SW in Hickory, close to everything. Longview Elementary is 0.4 mi.",
    "37th St Duplex": "Duplex on 37th St SW in Hickory, close to everything.",
    "Cedar Street MHC": "Cedar Street Homes, Connelly Springs: a quiet community on a private paved drive with wide grassy lots and woods out back. Minutes to I-40, 15 min to Morganton, 20 to Hickory. Hildebran Elementary 1.1 mi, East Burke Middle 1.2 mi, East Burke High 2 mi.",
    "Christ Cornerstone MHC": "Quiet street in Stanley, about 30 minutes from uptown Charlotte.",
    "Highway 70 MHC": "Quiet, treed mobile home community on U.S. Hwy 70 SW in Hildebran with friendly neighbors who look out for each other.",
    "Homestead MHC": "Small, quiet community on shaded lots just off S York Rd in south Gastonia. Dollar General under a mile, Food Lion and Walgreens about 3 miles, I-85 about 7 miles for an easy drive to Charlotte.",
    "Liberty Church MHC": "Quiet, treed community on Liberty Church Rd in Hickory with friendly, generous neighbors. Ray Childers Elementary 1.1 mi, East Burke Middle 4.2 mi, East Burke High 4.8 mi.",
}

# property, unit, town, beds, baths, sqft, rent, sale price (None = not for sale), condition, home details
UNITS = [
    ("17th Street MHC", "522", "Hickory", 2, 1, 750, 700, 10000, "NEEDS EXTENSIVE WORK and is priced for it",
     "Refrigerator and stove, heat, laundry hookups, vinyl floors. If you're handy, this is a cheap way into a place of your own: fix it up for rent credits, or buy it for $10,000."),
    ("37th St Duplex", "231", "Hickory", 2, 1, 800, 800, 10000, "NEEDS WORK (photos are older) and the rent is low to reflect that",
     "Refrigerator and stove, private patio, laundry hookups. Do the work yourself and we'll sign a long lease so you get the enjoyment out of it."),
    ("Cedar Street MHC", "1", "Connelly Springs", 2, 1, 800, 975, 25000, "FULLY RENOVATED and 100% rent ready",
     "New charcoal wood-look luxury vinyl plank floors, refrigerator and stove, pantry, central heat (bring your own window AC), laundry hookups, parking."),
    ("Cedar Street MHC", "2", "Connelly Springs", 5, 2, 1100, 1300, 45000, "RENT READY, the biggest home here by bedroom count",
     "Five bedrooms and two full baths for a big family. Air conditioning, refrigerator and stove, private balcony, laundry hookups, vinyl floors."),
    ("Cedar Street MHC", "3", "Connelly Springs", 2, 2, 1000, 1000, 30000, "NOT RENT READY YET (needs rehab) and priced low because of it",
     "Two full bathrooms, double sink vanity, refrigerator and stove, laundry hookups. Do the work yourself and we'll sign a long lease."),
    ("Cedar Street MHC", "5", "Connelly Springs", 3, 2, 1000, 1000, 25000, "NOT RENT READY YET: good bones, needs rehab, and we rehab it if nobody buys it",
     "Walk-in closets, dishwasher, refrigerator and stove, laundry hookups. Get your application in now and it's yours when it's done."),
    ("Cedar Street MHC", "6", "Connelly Springs", None, None, 5000, 500, None, "VACANT NOW with room for a double wide",
     "Bring your own mobile home and set up in a quiet community. About 5,000 sq ft with city water and sewer hookups, parking and a dumpster on site. Ask us about placing a new home here."),
    ("Cedar Street MHC", "10", "Connelly Springs", 3, 2, 1100, 1125, 35000, "RENT READY",
     "Two full baths, vaulted ceiling, private balcony and patio, refrigerator and stove, central heat, ceiling fan, window coverings, laundry hookups, wheelchair accessible."),
    ("Cedar Street MHC", "11", "Connelly Springs", 3, 1, 850, 995, 30000, "FULLY REHABBED and 100% rent ready",
     "A clean, quiet 3 bedroom (built 1989). Refrigerator and stove, private balcony and patio, storage, heat, laundry hookups, vinyl floors, parking."),
    ("Cedar Street MHC", "13", "Connelly Springs", 2, 2, 900, 1195, 30000, "FULLY RENOVATED and 100% rent ready",
     "Two full baths so nobody fights over the shower. Luxury vinyl plank floors, refrigerator and stove, private patio, heat, laundry hookups, ceiling fan, window coverings. Wheelchair accessible with handrails."),
    ("Christ Cornerstone MHC", "102", "Stanley", 2, 1, 800, 900, 25000, "RENT READY (we clean before move-in)",
     "Hardwood-look floors, refrigerator and stove, private patio, heat, laundry hookups. On-site maintenance."),
    ("Christ Cornerstone MHC", "112", "Stanley", 3, 1, 1000, 1195, 35000, "100% RENT READY",
     "New luxury vinyl plank floors, refrigerator and stove, indoor laundry hookups, central heat (bring your own window AC), shaded deck, yard, and an 8x8 storage building at no extra cost. 1975 home, priced accordingly."),
    ("Highway 70 MHC", "208G", "Hildebran", 2, 1, 900, 900, 25000, "NEEDS LIGHT TO MODERATE WORK (photos are older) and the price stays fair because of it",
     "A roomy 900 sq ft for a 2 bedroom. Refrigerator and stove, laundry hookups. Do the work yourself and we'll sign a long lease."),
    ("Highway 70 MHC", "304E", "Hildebran", 3, 2, 1200, 1195, 30000, "AS-IS, NEEDS MODERATE WORK",
     "The biggest home we have: 1,200 sq ft (built 1975) with a carport, pantry, double sink vanity, private patio, refrigerator and stove, heat, ceiling fan, laundry hookups, and a nice view."),
    ("Homestead MHC", "509-C", "Gastonia", 2, 1, 800, 800, 15000, "AS-IS, NEEDS MODERATE TO EXTENSIVE WORK, priced accordingly",
     "Built 1980. Refrigerator and stove, carpet, cable ready, private deck and patio, central heat (bring your own window AC). Mature trees shade the home in summer and help keep power bills down."),
    ("Homestead MHC", "511-A", "Gastonia", 2, 1, 800, 700, 5000, "HEAVY REHAB: the cheapest home we offer, priced at $5,000 because it needs real work",
     "Refrigerator and stove, private patio, heat. Rent it low, or buy it outright and put your labor into something you own. No photos yet; the video says it all."),
    ("Liberty Church MHC", "1", "Hickory", 2, 2, 900, 850, 20000, "NEEDS WORK: new carpet, linoleum repair, some paint and a deep clean",
     "Two full baths (built 1970). Refrigerator and stove, laundry hookups. Do those things yourself and you move to the front of the line, with rent credits if you qualify."),
    ("Liberty Church MHC", "5", "Hickory", 2, 1, 800, 800, 20000, "NEEDS SOME WORK, and the rent and sale price reflect that",
     "Refrigerator and stove, double sink vanity, heat, laundry hookups, vinyl floors."),
]

def money(n): return f"${n:,.0f}"

def build(prop, unit, town, beds, baths, sqft, rent, sale, cond, details):
    lot = beds is None
    dep = rent * 2
    if lot:
        head = f"MOBILE HOME LOT in {town}: {money(rent)}/mo lot rent. {cond}."
        home = f"THE LOT: {details}"
    else:
        own = f" FOR RENT OR FOR SALE: rent it for {money(rent)}/mo, or buy it for {money(sale)} + $500/mo lot rent" if sale else f": RENT {money(rent)}/mo"
        head = f"{beds} BED / {baths} BATH in {town}{own}. {sqft:,} sq ft. CONDITION: {cond}."
        home = f"THE HOME: {details}"
    move = (f"MOVE-IN MONEY: {'Lot rent' if lot else 'Rent'} {money(rent)}. Deposit {money(dep)} (2x rent, 100% refundable). Total move-in on the 1st: {money(rent + dep)}. "
            "Move in mid-month and you pay the deposit plus prorated rent. 12-month lease, dated the 1st; renters insurance required (about $15/mo). Available now.")
    util = "UTILITIES: " + UTIL[prop]
    qual = ("WHO QUALIFIES: Household income about 3x the rent (vouchers: 3x your portion). Section 8 welcome. Credit score is not the only factor; "
            "medical debt is ignored. Rental or utility debt may mean a higher deposit or a co-signer. Evictions over 7 years old are generally okay. Background is case by case.")
    see = (f"HOW TO SEE IT: Showings are self-guided after a free income check. Text {PHONE} with 3 months of income docs (bank app screenshots like Chime or Cash App are fine), "
           "proof of deposit funds, a photo ID and a selfie. You get a one-time door code, tour on your schedule, then apply ($40 per adult, charged only after you tour). First come, first COMPLETE.")
    pets = "PETS: All pets welcome, $500 one-time fee + $50/mo pet rent (more for several or large pets). Smoking outside only."
    rules = ("RULES: 1) Pay to stay. 2) Play to stay. You do your own yard work and respect your neighbors. Handy? Earn rent credits with your labor; we supply the materials.")
    own = ""
    if sale:
        own = f"RENT IT OR BUY IT: Every home we list is for rent or for sale. Buy this one for {money(sale)} cash + $500/mo lot rent: you own the home and rent the lot, and never pay rent on the home again. Sold as-is; walk through it before you buy."
    tail = f"Hablo Español. Equal Housing Opportunity. Call or text {PHONE} or Google \"Amkor Holdings available homes\"."
    parts = [head, home, move, util, qual, see, pets, rules, own, AREA[prop], tail]
    return "\n\n".join(p for p in parts if p)

OREGON = """2 BED / 1 BATH in Portland (Parkrose): RENT $1,600/mo. 900 sq ft, newly remodeled and move-in ready.

THE HOME: New carpet, paint and appliances (fridge, dishwasher, range), new electrical and blinds. Private backyard with patio, off-street assigned parking, free on-site laundry.

MOVE-IN MONEY: Rent $1,600. Deposit $1,600 (fully refundable; may increase based on screening). Total move-in: $3,200. 12-month lease; renters insurance required (about $15/mo).

UTILITIES: Water, sewer and garbage are included. You pay power only.

WHO QUALIFIES: Household income about 3x the rent (vouchers: 3x your portion). Section 8 welcome. Credit score is not the only factor; medical debt is ignored. Rental or utility debt may mean a higher deposit or prepaid rent. Evictions over 7 years old are generally okay, or with added security or a co-signer. Background is case by case.

HOW TO SEE IT: Remote or self-guided showings after a free income check. Text (704) 228-2540 with 3 months of income docs, a photo ID and a selfie. Screening fee $40 per adult (18+), charged only after income and deposit are verified. First come, first COMPLETE.

PETS: Allowed with documentation; no pet fee or pet rent in Oregon. No smoking.

RULES: 1) Pay to stay. 2) Play to stay. Tenant mows and handles pest control (keep food put away). Trade skills? Earn rent or deposit credit by working on one of our homes.

LOCATION: Minutes from restaurants, cafes, parks and shops in the Parkrose district, 10 minutes to PDX, 5 minutes to the Parkrose MAX station, 1 block from a park and Prescott Elementary. Parkrose Middle and High nearby.

City of Portland disclosures: applications are processed first-finished, first-served. This is not an Accessible Dwelling Unit as defined by the Oregon Structural Building Code and ICC A117.1.

Equal Housing Opportunity. Call or text (704) 228-2540."""

def sql_str(s): return "$d$" + s + "$d$"

out = []
rows = []
for u in UNITS:
    d = build(*u)
    rows.append((u[0], u[1], len(d)))
    out.append(f"update units u set description = {sql_str(d)} from properties p where p.id = u.property_id and p.name = {sql_str(u[0])} and u.unit_number = {sql_str(u[1])};")
rows.append(("105th & Wygant", "4648", len(OREGON)))
out.append(f"update units u set description = {sql_str(OREGON)} from properties p where p.id = u.property_id and p.name = $d$105th & Wygant$d$ and u.unit_number = $d$4648$d$;")
out.append("select p.name, u.unit_number, length(u.description) from units u join properties p on p.id=u.property_id where u.listed order by 1,2;")

if "--sql" in sys.argv:
    print("\n".join(out))
elif "--json" in sys.argv:
    print(json.dumps("\n".join(out)))
else:
    for r in rows: print(r)
    print("\n" + build(*UNITS[2]))
