// Suggests which unit an Increase account number belongs to, from its name.
// Account numbers are named "RENT · <address>" or "DEP · <address>", e.g. "RENT · 8364 Cedar St #1",
// "DEP · 208 US Hwy 70 SW Lot B", "RENT · 5322 NE Couch St Garage 36". A suggestion is only made when exactly one
// unit fits; everything else is left for staff to pick.

export type UnitOption = { id: string; unit_number: string; property_name: string; property_address: string | null };

const GENERIC = new Set([
  'st', 'street', 'rd', 'road', 'dr', 'drive', 'ave', 'avenue', 'way', 'ln', 'ne', 'nw', 'se', 'sw', 'n', 's', 'e', 'w',
  'us', 'hwy', 'highway', 'mhc', 'the', 'and', 'lot', 'unit', 'apt', 'duplex',
]);
const UNIT_NOISE = /\b(vacant|lot|not|rentable|unit|apt)\b/g;

const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/&/g, ' ')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

export function unitKey(unitNumber: string): string {
  return unitNumber.toLowerCase().replace(UNIT_NOISE, ' ').replace(/[^a-z0-9]/g, '');
}

export function parseName(name: string): { kind: 'rent' | 'deposit' | null; address: string } {
  const m = name.match(/^\s*(RENT|DEP|DEPOSIT)\s*[·:\-|]\s*(.+)$/i);
  if (!m) return { kind: null, address: name.trim() };
  return { kind: m[1].toUpperCase() === 'RENT' ? 'rent' : 'deposit', address: m[2].trim() };
}

// Candidate unit keys from an address, most specific first.
export function candidateKeys(address: string): string[] {
  const t = tokens(address).filter((x) => x !== 'lot' && x !== 'unit' && x !== 'apt');
  if (t.length === 0) return [];
  const last = t[t.length - 1];
  const firstNum = t.find((x) => /^\d+$/.test(x));
  const keys: string[] = [];
  if (firstNum && firstNum !== last) keys.push(firstNum + last); // "208 ... Lot B" -> 208b; "5322 ... Basement" -> 5322basement
  if (t.length >= 2) {
    keys.push(t[t.length - 2] + last); // "509-A" -> 509a
    keys.push(last + t[t.length - 2]); // "Garage 36" -> 36garage
  }
  keys.push(last); // "#1" -> 1
  for (let i = 0; i < t.length - 1; i++) if (/^\d+$/.test(t[i])) keys.push(t[i] + t[i + 1]); // "509-A Homestead" -> 509a
  for (const x of t) if (/\d/.test(x)) keys.push(x); // "515 17th St SW" -> 515
  return Array.from(new Set(keys));
}

export function suggestUnit(accountName: string, units: UnitOption[]): UnitOption | null {
  const { address } = parseName(accountName);
  const words = new Set(tokens(address).filter((x) => !GENERIC.has(x) && !/^\d+$/.test(x)));
  // Properties that share a distinctive word with the address ("cedar", "17th", "couch", "cornerstone", ...).
  const inProperty = units.filter((u) =>
    tokens(`${u.property_name} ${u.property_address ?? ''}`).some((w) => !GENERIC.has(w) && !/^\d+$/.test(w) && words.has(w)),
  );
  const pool = inProperty.length ? inProperty : units;
  for (const key of candidateKeys(address)) {
    const hits = pool.filter((u) => unitKey(u.unit_number) === key);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) return null;
  }
  return null;
}
