import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * One search across units, tenants and money. Typing "124" finds unit 124 and who lives there (and any $124.00
 * transaction); a name finds the tenant and their unit; "$975" or "975.00" finds every charge, payment and credit of
 * that amount with its tenant and unit. Runs with the staff user's own session, so RLS applies.
 */
type Person = { id: string; first_name: string; last_name: string };
type UnitRef = { id: string; unit_number: string; properties: { name: string } | null };
type LeaseRef = { id: string; status: string; units: UnitRef | null; lease_tenants: { is_primary: boolean; tenants: Person | null }[] };

export type UnitHit = { unitId: string; unit: string; property: string; leaseId: string | null; leaseStatus: string | null; tenants: Person[] };
export type TenantHit = { tenant: Person & { phone: string | null; email: string | null }; homes: { leaseId: string; unit: string; property: string; status: string }[] };
export type TxnHit = {
  id: string; kind: "Payment" | "Charge" | "Credit"; date: string; amount: number; what: string; void: boolean;
  leaseId: string | null; unit: string; property: string; tenants: Person[];
};
export type SearchResults = { q: string; units: UnitHit[]; tenants: TenantHit[]; transactions: TxnHit[]; amount: number | null };

const clean = (q: string) => q.replace(/[%,()*\\]/g, " ").replace(/\s+/g, " ").trim();
export { asAmount } from "./search-amount";
import { asAmount } from "./search-amount";
const LIVE = ["active", "eviction", "draft"];
const leaseSelect = "id, status, units(id, unit_number, properties(name)), lease_tenants(is_primary, tenants(id, first_name, last_name))";
const peopleOf = (l: LeaseRef | null) =>
  (l?.lease_tenants ?? []).sort((a, b) => Number(b.is_primary) - Number(a.is_primary)).map((x) => x.tenants).filter((t): t is Person => !!t);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function searchAll(sb: SupabaseClient<any>, raw: string, o: { only?: "transactions" } = {}): Promise<SearchResults> {
  const q = clean(raw);
  const amount = asAmount(raw);
  const out: SearchResults = { q, units: [], tenants: [], transactions: [], amount };
  if (!q) return out;
  const like = `%${q}%`;

  // Transactions: by amount, or by check / reference number.
  const money = async () => {
    const ref = q.length >= 3 ? `%${q}%` : null;
    if (amount == null && !ref) return;
    let pq = sb.from("payments").select(`id, amount, payment_date, method, reference, voided_at, returned_at, tenants(id, first_name, last_name), leases(${leaseSelect})`).order("payment_date", { ascending: false }).limit(50);
    pq = amount != null && ref ? pq.or(`amount.eq.${amount},reference.ilike.${ref}`) : amount != null ? pq.eq("amount", amount) : pq.ilike("reference", ref!);
    const [p, c, cr] = await Promise.all([
      pq,
      amount != null ? sb.from("charges").select(`id, amount, due_date, description, voided_at, leases(${leaseSelect})`).eq("amount", amount).order("due_date", { ascending: false }).limit(50) : Promise.resolve({ data: [] }),
      amount != null ? sb.from("credits").select(`id, amount, credit_date, description, voided_at, leases(${leaseSelect})`).eq("amount", amount).order("credit_date", { ascending: false }).limit(50) : Promise.resolve({ data: [] }),
    ]);
    const where = (l: LeaseRef | null) => ({ leaseId: l?.id ?? null, unit: l?.units?.unit_number ?? "", property: l?.units?.properties?.name ?? "" });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (p.data ?? []) as any[]) {
      const l = r.leases as LeaseRef | null;
      out.transactions.push({ id: r.id, kind: "Payment", date: r.payment_date, amount: Number(r.amount), void: !!(r.voided_at || r.returned_at),
        what: [r.method?.replace(/_/g, " "), r.reference, r.returned_at ? "returned" : r.voided_at ? "voided" : ""].filter(Boolean).join(" · "),
        ...where(l), tenants: r.tenants ? [r.tenants as Person] : peopleOf(l) });
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (c.data ?? []) as any[]) out.transactions.push({ id: r.id, kind: "Charge", date: r.due_date, amount: Number(r.amount), void: !!r.voided_at, what: r.description, ...where(r.leases), tenants: peopleOf(r.leases) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    for (const r of (cr.data ?? []) as any[]) out.transactions.push({ id: r.id, kind: "Credit", date: r.credit_date, amount: Number(r.amount), void: !!r.voided_at, what: r.description, ...where(r.leases), tenants: peopleOf(r.leases) });
    out.transactions.sort((a, b) => b.date.localeCompare(a.date));
  };
  if (o.only === "transactions") { await money(); return out; }

  // Units: by unit number, or by community name / street.
  const units = async () => {
    const { data: props } = await sb.from("properties").select("id").or(`name.ilike.${like},address_line1.ilike.${like}`).limit(20);
    const propIds = (props ?? []).map((x) => x.id);
    let uq = sb.from("units").select("id, unit_number, properties(name), leases(id, status, start_date, lease_tenants(is_primary, tenants(id, first_name, last_name)))").limit(40);
    uq = propIds.length ? uq.or(`unit_number.ilike.${like},property_id.in.(${propIds.join(",")})`) : uq.ilike("unit_number", like);
    const { data } = await uq;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const rows = ((data ?? []) as any[]).map((u) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const leases = ((u.leases ?? []) as any[]).sort((a, b) => Number(LIVE.includes(b.status)) - Number(LIVE.includes(a.status)) || String(b.start_date).localeCompare(String(a.start_date)));
      const l = leases[0] ?? null;
      return { unitId: u.id, unit: u.unit_number, property: u.properties?.name ?? "", leaseId: l?.id ?? null, leaseStatus: l?.status ?? null, tenants: peopleOf(l) };
    });
    // Exact unit number first ("124" before "1240").
    const exact = q.toLowerCase();
    out.units = rows.sort((a, b) => Number(b.unit.toLowerCase() === exact) - Number(a.unit.toLowerCase() === exact) || a.property.localeCompare(b.property) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
  };

  // Tenants: every word must be in the first or last name, or the text is in the phone or email.
  const people = async () => {
    const words = q.split(" ").filter(Boolean).slice(0, 4);
    let tq = sb.from("tenants").select(`id, first_name, last_name, phone, email, lease_tenants(leases(id, status, units(unit_number, properties(name))))`).is("archived_at", null).limit(40);
    const digits = q.replace(/\D/g, "");
    if (words.length > 1) for (const w of words) tq = tq.or(`first_name.ilike.%${w}%,last_name.ilike.%${w}%`);
    else tq = tq.or(`first_name.ilike.${like},last_name.ilike.${like},email.ilike.${like}${digits.length >= 4 ? `,phone.ilike.%${digits}%` : ""}`);
    const { data } = await tq;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    out.tenants = ((data ?? []) as any[]).map((t) => ({
      tenant: { id: t.id, first_name: t.first_name, last_name: t.last_name, phone: t.phone, email: t.email },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      homes: ((t.lease_tenants ?? []) as any[]).map((x) => x.leases).filter(Boolean)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((l: any) => ({ leaseId: l.id, unit: l.units?.unit_number ?? "", property: l.units?.properties?.name ?? "", status: l.status }))
        .sort((a: { status: string }, b: { status: string }) => Number(LIVE.includes(b.status)) - Number(LIVE.includes(a.status))),
    }));
  };

  await Promise.all([units(), people(), amount != null || /\d/.test(q) ? money() : Promise.resolve()]);
  return out;
}
