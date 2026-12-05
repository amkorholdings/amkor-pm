import "server-only";
import { supabaseAdmin } from "../supabase/admin";

/**
 * Turns the raw Buildium export (as captured from Buildium's own web API and stored in import_dumps)
 * into properties, units, tenants, leases, charges, payments and credits.
 *
 * Idempotent: everything imported carries source 'import:buildium' (or a buildium_id), and a re-run
 * first removes what the previous run created, so you can import again after fixing something.
 */

type Addr = { Line1?: string; City?: string; State?: string; PostalCode?: string; Latitude?: number | null; Longitude?: number | null } | null;
type DumpUnit = { Id: number; UnitNumber: string; Residents?: string; LeaseId?: number | null; BedType?: string; BathType?: string; Size?: number; Description?: string; Rent?: number; Address?: Addr; HasCurrentLease?: boolean };
type DumpProperty = { Id: number; Name: string; SubtypeName?: string; Description?: string; Address?: Addr; detail?: { Address?: Addr; YearBuilt?: number; Description?: string }; units: DumpUnit[] };
type DumpTenant = { Id: number; FirstName: string; LastName: string; Email?: string | null; AlternateEmail?: string | null; Mobile?: string; Home?: string; Work?: string; MoveInDate?: string | null; MoveOutDate?: string | null; Comment?: string };
type LedgerRow = [number, string, string, string, number, number, number, string, number | null, [string, number, number][]];
type DumpLease = {
  Id: number; BuildingId: number; UnitId: number; PropertyName: string; UnitNumber: string; LeaseStartDate: string; LeaseEndDate: string;
  LeaseType: number; LeaseStatus: number; PaymentDueDay: number; ResidentNames: string; IsEvictionPending: boolean; Rent: number; MoveOutDate?: string | null;
  Comments?: string | null; unitAddress?: Addr; tenants: DumpTenant[];
  balance?: { AccountBalance?: number; DepositsHeld?: number; PrepaymentsBalance?: number; LateFeeInformation?: string };
  rent?: { Amount?: number; NextChargeDate?: string; PostDaysInAdvance?: number; Cycle?: string; RentCycle?: string; Frequency?: string };
  RentCycle?: string; Cycle?: string;
  ledger: LedgerRow[];
};
export type BuildiumDump = { exported_at: string; properties: DumpProperty[]; leases: DumpLease[] };

const SRC = "import:buildium";
const num = (s?: string | null) => { const m = (s ?? "").match(/[\d.]+/); return m ? Number(m[0]) : null; };
const clean = (s?: string | null) => (s ?? "").trim() || null;
const mtm = (d: string) => !d || d >= "2050-01-01";
const methodOf = (pm: number): string => ({ 10001: "ach", 10002: "card", 1: "cash", 2: "check", 4: "money_order", 6: "money_order", 8: "cash" } as Record<number, string>)[pm] ?? "other";
const propertyType = (p: DumpProperty) => /MHC|mobile|manufactured/i.test(p.Name) ? "mobile_home_community" : /duplex|multi/i.test(p.SubtypeName ?? "") || /duplex/i.test(p.Name) ? "multifamily" : "single_family";
const unitStatus = (u: DumpUnit) => /not rentable|off ?market/i.test(u.UnitNumber) ? "off_market" : u.LeaseId ? "occupied" : "vacant";
function categoryOf(memo: string, gl: string): string {
  const m = `${memo} ${gl}`.toLowerCase();
  if (/late fee/.test(m)) return "LATE_FEE";
  if (/returned payment|nsf/.test(m)) return "NSF_FEE";
  if (/deposit/.test(m)) return "DEPOSIT";
  if (/pet/.test(m)) return "PET_RENT";
  if (/court|filing|eviction|legal/.test(m)) return "COURT_FEE";
  if (/water|sewer|electric|utilit|trash/.test(m)) return "UTILITY";
  if (/repair|damage|maint|clean/.test(m)) return "MAINT";
  if (/eft|cc |credit card|convenience/.test(m)) return "OTHER";
  if (/rent/.test(m)) return "RENT";
  return "OTHER";
}

export type ImportSummary = Record<string, number | string | string[]>;

export async function importBuildium(dump: BuildiumDump, opts: { dryRun?: boolean; asOf?: string } = {}): Promise<ImportSummary> {
  const db = supabaseAdmin();
  const asOf = opts.asOf ?? new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const warnings: string[] = [];
  const sum: ImportSummary = { properties: 0, units: 0, tenants: 0, leases: 0, charges: 0, payments: 0, credits: 0, returned_payments: 0, adjustments: 0, warnings };

  // ------------------------------------------------------------ plan
  const props = dump.properties.map((p) => {
    const a = p.detail?.Address ?? p.Address;
    return {
      buildium_id: String(p.Id), name: p.Name, property_type: propertyType(p),
      address_line1: clean(a?.Line1), city: clean(a?.City), state: clean(a?.State), zip: clean(a?.PostalCode),
      description: clean(p.detail?.Description ?? p.Description),
      units: p.units.map((u) => ({
        buildium_id: String(u.Id), unit_number: u.UnitNumber.replace(/\s*-\s*(VACANT LOT|NOT RENTABLE)\s*$/i, "").trim(),
        address_line1: clean(u.Address?.Line1) !== clean(a?.Line1) ? clean(u.Address?.Line1) : null,
        beds: num(u.BedType), baths: num(u.BathType), sqft: u.Size || null, year_built: p.detail?.YearBuilt || null,
        market_rent: u.Rent || null, status: unitStatus(u), description: clean(u.Description),
        accessibility: /VACANT LOT|NOT RENTABLE/i.test(u.UnitNumber) ? u.UnitNumber : null,
      })),
    };
  });
  sum.properties = props.length;
  sum.units = props.reduce((s, p) => s + p.units.length, 0);

  const tenantsById = new Map<string, { buildium_id: string; first_name: string; last_name: string; email: string | null; phone: string | null; alt_phone: string | null; notes: string | null }>();
  for (const l of dump.leases) for (const t of l.tenants ?? []) {
    tenantsById.set(String(t.Id), {
      buildium_id: String(t.Id), first_name: t.FirstName?.trim() || "Unknown", last_name: t.LastName?.trim() || "",
      email: clean(t.Email) ?? clean(t.AlternateEmail), phone: clean(t.Mobile) ?? clean(t.Home) ?? clean(t.Work),
      alt_phone: clean(t.Mobile) ? (clean(t.Home) ?? clean(t.Work)) : null, notes: clean(t.Comment),
    });
  }
  sum.tenants = tenantsById.size;
  sum.leases = dump.leases.length;
  if (opts.dryRun) return { ...sum, ledger_rows: dump.leases.reduce((s, l) => s + l.ledger.length, 0), as_of: asOf, dry_run: "yes" };

  // ------------------------------------------------------------ wipe a previous run
  const { data: oldLeases } = await db.from("leases").select("id").like("buildium_id", "%");
  if (oldLeases?.length) {
    const ids = oldLeases.map((l) => l.id);
    for (const t of ["allocations", "charges", "payments", "credits", "recurring_charges", "lease_tenants", "collection_log"]) {
      await db.from(t).delete().in("lease_id", ids);
    }
    await db.from("leases").delete().in("id", ids);
  }
  await db.from("tenants").delete().like("buildium_id", "%");
  await db.from("units").delete().like("buildium_id", "%");
  await db.from("properties").delete().like("buildium_id", "%");

  // ------------------------------------------------------------ properties & units
  const unitIdByBuildium = new Map<string, string>();
  for (const p of props) {
    const { units, ...row } = p;
    const { data: pr, error } = await db.from("properties").insert(row).select("id").single();
    if (error) throw new Error(`property ${p.name}: ${error.message}`);
    const { data: us, error: ue } = await db.from("units").insert(units.map((u) => ({ ...u, property_id: pr.id }))).select("id, buildium_id");
    if (ue) throw new Error(`units for ${p.name}: ${ue.message}`);
    for (const u of us ?? []) unitIdByBuildium.set(u.buildium_id, u.id);
  }

  // ------------------------------------------------------------ tenants
  const tenantIdByBuildium = new Map<string, string>();
  const tenantIdByName = new Map<string, string>();
  const { data: ts, error: te } = await db.from("tenants").insert([...tenantsById.values()]).select("id, buildium_id, first_name, last_name");
  if (te) throw new Error(`tenants: ${te.message}`);
  for (const t of ts ?? []) { tenantIdByBuildium.set(t.buildium_id, t.id); tenantIdByName.set(`${t.first_name} ${t.last_name}`.toLowerCase(), t.id); }

  // ------------------------------------------------------------ leases + money
  for (const l of dump.leases) {
    const unitId = unitIdByBuildium.get(String(l.UnitId));
    if (!unitId) { warnings.push(`lease ${l.Id} (${l.PropertyName} #${l.UnitNumber}): unit not found`); continue; }
    const rentAmt = Number(l.rent?.Amount ?? l.Rent ?? 0);
    const pct = /(\d+(?:\.\d+)?)%/.exec(l.balance?.LateFeeInformation ?? "");
    const cycleRaw = String(l.rent?.Cycle ?? l.rent?.RentCycle ?? l.rent?.Frequency ?? l.RentCycle ?? l.Cycle ?? "");
    const rentFrequency = /year|annual/i.test(cycleRaw) ? "yearly" : /quarter/i.test(cycleRaw) ? "quarterly" : "monthly";
    if (!cycleRaw && rentAmt >= 3000) warnings.push(`lease ${l.Id} (${l.PropertyName} #${l.UnitNumber}): rent ${rentAmt} with no billing cycle in the dump — check whether it bills yearly`);
    const lease = {
      unit_id: unitId, buildium_id: String(l.Id),
      status: l.IsEvictionPending ? "eviction" : "active",
      start_date: l.LeaseStartDate, end_date: mtm(l.LeaseEndDate) ? null : l.LeaseEndDate,
      move_in_date: l.tenants?.[0]?.MoveInDate ?? l.LeaseStartDate, move_out_date: l.MoveOutDate ?? null,
      rent_amount: 0,                                   // set after insert so the trigger doesn't create a rent rule from the lease start
      rent_due_day: l.PaymentDueDay && l.PaymentDueDay >= 1 && l.PaymentDueDay <= 28 ? l.PaymentDueDay : 1, rent_frequency: rentFrequency,
      deposit_amount: Number(l.balance?.DepositsHeld ?? 0),
      grace_days: 5, late_fee_type: pct ? "percent" : "none", late_fee_amount: pct ? Number(pct[1]) : 0,
      notes: [l.Comments, l.balance?.LateFeeInformation ? `Buildium late fee policy: ${l.balance.LateFeeInformation}` : null, `Imported from Buildium lease ${l.Id} on ${asOf}`].filter(Boolean).join("\n"),
    };
    const { data: lr, error: le } = await db.from("leases").insert(lease).select("id").single();
    if (le) { warnings.push(`lease ${l.Id}: ${le.message}`); continue; }
    const leaseId = lr.id;
    await db.from("leases").update({ rent_amount: rentAmt }).eq("id", leaseId);
    await db.from("units").update({ status: "occupied" }).eq("id", unitId);

    // tenants on the lease
    const lt = (l.tenants ?? []).map((t, i) => ({ lease_id: leaseId, tenant_id: tenantIdByBuildium.get(String(t.Id))!, is_primary: i === 0 })).filter((x) => x.tenant_id);
    if (lt.length) await db.from("lease_tenants").insert(lt);

    // recurring rent, starting from Buildium's next charge date (earlier months are in the ledger)
    if (rentAmt > 0) {
      const next = l.rent?.NextChargeDate && l.rent.NextChargeDate > asOf ? l.rent.NextChargeDate : asOf;
      const day = Math.min(28, Number(next.slice(8, 10)) || lease.rent_due_day);
      await db.from("recurring_charges").insert({ lease_id: leaseId, category: "RENT", description: "Rent", amount: rentAmt, day_of_month: day, start_date: next, end_date: lease.end_date, frequency: rentFrequency });
    }

    // ledger → charges / payments / credits
    const charges: Record<string, unknown>[] = [], payments: Record<string, unknown>[] = [], credits: Record<string, unknown>[] = [];
    const reversals = new Map<number, string>(); // original payment buildium id -> reversal date
    for (const e of l.ledger) {
      const [bid, date, type, memo, amount, , pm, check, reversedId, entries] = e;
      const gl = entries?.[0]?.[0] ?? "";
      const amt = Math.abs(Number(amount));
      if (!amt) continue;
      switch (type) {
        case "Charge":
          if (/prepayment/i.test(memo)) break; // Buildium's internal prepayment holding entries net to zero
          charges.push({ lease_id: leaseId, category: categoryOf(memo, gl), description: memo || gl || "Charge", amount: amt, due_date: date, source: `${SRC} #${bid}` });
          break;
        case "Payment":
          payments.push({ lease_id: leaseId, amount: amt, payment_date: date, method: methodOf(pm), reference: `buildium:${bid}`, notes: [memo, check ? `check #${check}` : null].filter(Boolean).join(" · "), source: SRC,
            tenant_id: tenantIdByName.get(memo.replace(/^by\s+/i, "").toLowerCase()) ?? lt[0]?.tenant_id ?? null, _bid: bid });
          break;
        case "Reversed Payment":
          if (reversedId) reversals.set(reversedId, date);
          break;
        case "Credit":
          credits.push({ lease_id: leaseId, category: categoryOf(memo, gl), description: memo || "Credit", amount: amt, credit_date: date, source: `${SRC} #${bid}` });
          break;
        // "Applied Prepayment" / "Applied Deposit" are Buildium bookkeeping moves, not money in or out.
      }
    }
    for (const p of payments) { const r = reversals.get(p._bid as number); if (r) { p.returned_at = `${r}T12:00:00-04:00`; (sum.returned_payments as number)++; } delete p._bid; }
    // Insert payments/credits first, then charges, so the allocation trigger does less work per row.
    for (let i = 0; i < payments.length; i += 200) { const { error } = await db.from("payments").insert(payments.slice(i, i + 200)); if (error) warnings.push(`payments lease ${l.Id}: ${error.message}`); }
    for (let i = 0; i < credits.length; i += 200) { const { error } = await db.from("credits").insert(credits.slice(i, i + 200)); if (error) warnings.push(`credits lease ${l.Id}: ${error.message}`); }
    for (let i = 0; i < charges.length; i += 200) { const { error } = await db.from("charges").insert(charges.slice(i, i + 200)); if (error) warnings.push(`charges lease ${l.Id}: ${error.message}`); }
    (sum.charges as number) += charges.length; (sum.payments as number) += payments.length; (sum.credits as number) += credits.length;

    // Make the balance match Buildium exactly as of the cutover.
    const target = Number(l.balance?.AccountBalance ?? 0);
    const { data: bal } = await db.from("lease_balances").select("balance").eq("lease_id", leaseId).single();
    const diff = Math.round((target - Number(bal?.balance ?? 0)) * 100) / 100;
    if (Math.abs(diff) >= 0.01) {
      (sum.adjustments as number)++;
      if (diff > 0) await db.from("charges").insert({ lease_id: leaseId, category: "OTHER", description: `Balance adjustment to match Buildium (${asOf})`, amount: diff, due_date: asOf, source: `${SRC} adjustment` });
      else await db.from("credits").insert({ lease_id: leaseId, category: "OTHER", description: `Balance adjustment to match Buildium (${asOf})`, amount: -diff, credit_date: asOf, source: `${SRC} adjustment` });
    }
  }
  return { ...sum, as_of: asOf };
}
