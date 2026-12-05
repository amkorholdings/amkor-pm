/**
 * Import Buildium CSV exports.
 *
 *   npm run import:buildium -- rentroll  exports/rent-roll.csv  [--dry-run]
 *   npm run import:buildium -- tenants   exports/tenants.csv    [--dry-run]
 *   npm run import:buildium -- balances  exports/rent-roll.csv  --as-of 2026-10-31 [--dry-run]
 *   npm run import:buildium -- ledger    exports/transactions.csv [--dry-run]
 *
 * Order: rentroll → tenants → (balances OR ledger).
 *   balances = one "Opening balance from Buildium" line per lease (simple, recommended cutover)
 *   ledger   = full transaction history (charges, payments, credits)
 *
 * Column names are matched loosely (case/spacing/punctuation ignored) against the aliases below,
 * so small differences between Buildium report versions don't matter. --dry-run prints how each
 * column was matched and what would be created, without writing anything.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local
 */
import { readFileSync } from "fs";
import { parse } from "csv-parse/sync";
import { config } from "dotenv";
import { createClient, SupabaseClient } from "@supabase/supabase-js";

config({ path: ".env.local" });

type Row = Record<string, string>;
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIASES: Record<string, string[]> = {
  property:   ["property", "propertyname", "building", "rentalproperty"],
  unit:       ["unit", "unitnumber", "unitname", "unitno"],
  address:    ["address", "unitaddress", "propertyaddress", "street", "addressline1"],
  city:       ["city"],
  state:      ["state"],
  zip:        ["zip", "zipcode", "postalcode"],
  beds:       ["beds", "bedrooms", "bed"],
  baths:      ["baths", "bathrooms", "bath"],
  sqft:       ["sqft", "squarefeet", "size", "unitsize"],
  marketRent: ["marketrent"],
  tenants:    ["tenants", "tenant", "tenantname", "residents", "resident", "name"],
  firstName:  ["firstname", "first"],
  lastName:   ["lastname", "last"],
  email:      ["email", "emailaddress", "primaryemail"],
  phone:      ["phone", "phonenumber", "mobilephone", "cellphone", "primaryphone", "mobile", "homephone"],
  leaseStart: ["leasestart", "leasestartdate", "startdate", "leasefrom", "movein", "moveindate"],
  leaseEnd:   ["leaseend", "leaseenddate", "enddate", "leaseto"],
  rent:       ["rent", "monthlyrent", "rentamount", "currentrent", "leaserent"],
  deposit:    ["deposit", "securitydeposit", "depositheld", "depositsheld"],
  balance:    ["balance", "balancedue", "currentbalance", "totalbalance", "amountdue", "outstandingbalance"],
  leaseStatus:["leasestatus", "status"],
  date:       ["date", "transactiondate", "postdate", "duedate"],
  type:       ["type", "transactiontype"],
  memo:       ["memo", "description", "glaccount", "account", "chargetype"],
  amount:     ["amount", "totalamount"],
  charge:     ["charges", "charge", "debit"],
  payment:    ["payments", "payment", "credit", "credits"],
  reference:  ["reference", "ref", "checknumber", "referencenumber"],
};

function headerMap(headers: string[]) {
  const map: Record<string, string> = {};
  for (const [field, aliases] of Object.entries(ALIASES)) {
    const h = headers.find((x) => aliases.includes(norm(x)));
    if (h) map[field] = h;
  }
  return map;
}

function load(path: string) {
  const text = readFileSync(path, "utf8").replace(/^﻿/, "");
  // Buildium reports sometimes have title lines above the header: start at the first line that looks like a header.
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /property|unit|tenant|date/i.test(l) && l.includes(","));
  const rows = parse(lines.slice(Math.max(start, 0)).join("\n"), { columns: true, skip_empty_lines: true, relax_column_count: true, trim: true }) as Row[];
  const headers = rows.length ? Object.keys(rows[0]) : [];
  const map = headerMap(headers);
  return { rows, headers, map, get: (r: Row, f: string) => (map[f] ? (r[map[f]] ?? "").trim() : "") };
}

function money(s: string): number | null {
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || s.startsWith("-");
  const n = Number(s.replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(n) || s.replace(/[^0-9]/g, "") === "") return null;
  return neg ? -n : n;
}

function isoDate(s: string): string | null {
  if (!s) return null;
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function splitNames(s: string): { first: string; last: string }[] {
  return s.split(/;|\s&\s|\sand\s|\n|,(?=\s*[A-Z][a-z]+\s+[A-Z])/).map((x) => x.trim()).filter(Boolean).map((full) => {
    if (full.includes(",")) { const [last, first] = full.split(",").map((x) => x.trim()); return { first, last }; }
    const parts = full.split(/\s+/);
    return { first: parts.slice(0, -1).join(" ") || parts[0], last: parts.length > 1 ? parts[parts.length - 1] : "" };
  });
}

function report(kind: string, f: ReturnType<typeof load>, needed: string[]) {
  console.log(`\n${kind}: ${f.rows.length} rows`);
  console.log("Columns found:", f.headers.join(" | "));
  for (const k of needed) console.log(`  ${k.padEnd(11)} ← ${f.map[k] ?? "(not found)"}`);
  const missing = needed.filter((k) => !f.map[k]);
  return missing;
}

// --------------------------------------------------------------------------- lookups
async function propertyId(db: SupabaseClient, name: string, extra: Record<string, unknown>, dry: boolean, cache: Map<string, string>) {
  const key = norm(name);
  if (cache.has(key)) return cache.get(key)!;
  const { data } = await db.from("properties").select("id, name");
  const hit = (data ?? []).find((p) => norm(p.name) === key);
  if (hit) { cache.set(key, hit.id); return hit.id; }
  if (dry) { console.log(`  + property "${name}"`); cache.set(key, "dry-" + key); return "dry-" + key; }
  const { data: ins, error } = await db.from("properties").insert({ name, ...extra }).select("id").single();
  if (error) throw error;
  console.log(`  + property "${name}"`);
  cache.set(key, ins.id);
  return ins.id;
}

async function findUnit(db: SupabaseClient, propertyName: string, unit: string) {
  const { data } = await db.from("units").select("id, unit_number, properties!inner(name)");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (data ?? []).find((u: any) => norm(u.properties.name) === norm(propertyName) && norm(u.unit_number) === norm(unit || "1"));
}

async function liveLease(db: SupabaseClient, unitId: string) {
  const { data } = await db.from("leases").select("id").eq("unit_id", unitId).in("status", ["active", "eviction"]).maybeSingle();
  return data?.id as string | undefined;
}

// --------------------------------------------------------------------------- commands
async function importRentRoll(db: SupabaseClient, path: string, dry: boolean) {
  const f = load(path);
  const missing = report("Rent roll", f, ["property", "unit", "tenants", "leaseStart", "leaseEnd", "rent", "deposit", "marketRent", "beds", "baths"]);
  if (missing.includes("property")) throw new Error("No Property column found — check the export.");
  const props = new Map<string, string>();
  let units = 0, leases = 0, skipped = 0;

  for (const r of f.rows) {
    const pname = f.get(r, "property");
    if (!pname || /^total/i.test(pname)) continue;
    const unitNo = f.get(r, "unit") || "1";
    const pid = await propertyId(db, pname, { city: f.get(r, "city") || null, state: f.get(r, "state") || "NC", zip: f.get(r, "zip") || null }, dry, props);

    let unit = dry ? undefined : await findUnit(db, pname, unitNo);
    const names = f.get(r, "tenants");
    const occupied = !!names && !/vacant/i.test(names);
    if (!unit) {
      const row = {
        property_id: pid, unit_number: unitNo, address_line1: f.get(r, "address") || null,
        beds: money(f.get(r, "beds")), baths: money(f.get(r, "baths")), sqft: money(f.get(r, "sqft")),
        market_rent: money(f.get(r, "marketRent")) ?? money(f.get(r, "rent")), status: occupied ? "occupied" : "vacant",
      };
      if (dry) console.log(`  + unit ${pname} #${unitNo} (${row.status})`);
      else {
        const { data, error } = await db.from("units").insert(row).select("id, unit_number").single();
        if (error) { console.error(`  ! unit ${pname} #${unitNo}: ${error.message}`); continue; }
        unit = { ...data, properties: [{ name: pname }] };
      }
      units++;
    }
    if (!occupied) continue;

    const start = isoDate(f.get(r, "leaseStart"));
    const rent = money(f.get(r, "rent"));
    if (!start || rent == null) { console.warn(`  ! ${pname} #${unitNo}: no lease start or rent — lease skipped`); skipped++; continue; }
    if (unit && (await liveLease(db, unit.id))) continue; // already imported

    const people = splitNames(names);
    if (dry) {
      console.log(`  + lease ${pname} #${unitNo}: ${people.map((p) => `${p.first} ${p.last}`).join(", ")} · $${rent} from ${start}`);
      leases++;
      continue;
    }
    // Recurring rent from the start date would re-create years of charges. Start the rent rule at the
    // next due date after cutover; history comes in through `balances` or `ledger`.
    const { data: lease, error } = await db.from("leases").insert({
      unit_id: unit!.id, status: "active", start_date: start, end_date: isoDate(f.get(r, "leaseEnd")),
      rent_amount: 0, deposit_amount: money(f.get(r, "deposit")) ?? 0, notes: "Imported from Buildium",
    }).select("id").single();
    if (error) { console.error(`  ! lease ${pname} #${unitNo}: ${error.message}`); continue; }
    await db.from("leases").update({ rent_amount: rent }).eq("id", lease.id);
    await db.from("units").update({ status: "occupied" }).eq("id", unit!.id);
    const firstOfNext = new Date(); firstOfNext.setMonth(firstOfNext.getMonth() + 1, 1);
    await db.from("recurring_charges").insert({
      lease_id: lease.id, category: "RENT", description: "Rent", amount: rent, day_of_month: 1,
      start_date: firstOfNext.toISOString().slice(0, 10), end_date: isoDate(f.get(r, "leaseEnd")),
    });
    for (const [i, p] of people.entries()) {
      const { data: existing } = await db.from("tenants").select("id").ilike("first_name", p.first).ilike("last_name", p.last).maybeSingle();
      const tid = existing?.id ?? (await db.from("tenants").insert({ first_name: p.first, last_name: p.last }).select("id").single()).data!.id;
      await db.from("lease_tenants").insert({ lease_id: lease.id, tenant_id: tid, is_primary: i === 0 });
    }
    leases++;
  }
  console.log(`\nDone${dry ? " (dry run — nothing written)" : ""}: ${props.size} properties seen, ${units} units added, ${leases} leases added, ${skipped} skipped.`);
  if (!dry) console.log("Rent will start posting on the 1st of next month. Next: run `tenants` for contact info, then `balances` or `ledger`.");
}

async function importTenants(db: SupabaseClient, path: string, dry: boolean) {
  const f = load(path);
  report("Tenants", f, ["firstName", "lastName", "tenants", "email", "phone", "property", "unit"]);
  let updated = 0, created = 0;
  for (const r of f.rows) {
    let first = f.get(r, "firstName"), last = f.get(r, "lastName");
    if (!first && f.get(r, "tenants")) ({ first, last } = splitNames(f.get(r, "tenants"))[0] ?? { first: "", last: "" });
    if (!first) continue;
    const patch = { email: f.get(r, "email") || null, phone: f.get(r, "phone") || null };
    const { data: hit } = await db.from("tenants").select("id").ilike("first_name", first).ilike("last_name", last ?? "").maybeSingle();
    if (dry) { console.log(`  ${hit ? "~" : "+"} ${first} ${last} ${patch.phone ?? ""} ${patch.email ?? ""}`); hit ? updated++ : created++; continue; }
    if (hit) { await db.from("tenants").update(patch).eq("id", hit.id); updated++; }
    else { await db.from("tenants").insert({ first_name: first, last_name: last ?? "", ...patch }); created++; }
  }
  console.log(`\nDone${dry ? " (dry run)" : ""}: ${updated} tenants updated, ${created} created.`);
}

async function importBalances(db: SupabaseClient, path: string, asOf: string, dry: boolean) {
  const f = load(path);
  const missing = report("Balances", f, ["property", "unit", "balance"]);
  if (missing.length) throw new Error("Need Property, Unit and Balance columns.");
  let n = 0, total = 0;
  for (const r of f.rows) {
    const pname = f.get(r, "property"); const bal = money(f.get(r, "balance"));
    if (!pname || /^total/i.test(pname) || !bal) continue;
    const unit = await findUnit(db, pname, f.get(r, "unit"));
    const leaseId = unit && (await liveLease(db, unit.id));
    if (!leaseId) { console.warn(`  ! no live lease for ${pname} #${f.get(r, "unit")} — skipped ($${bal})`); continue; }
    const { count } = await db.from("charges").select("id", { count: "exact", head: true }).eq("lease_id", leaseId).eq("source", "import:opening");
    const { count: c2 } = await db.from("credits").select("id", { count: "exact", head: true }).eq("lease_id", leaseId).eq("source", "import:opening");
    if ((count ?? 0) + (c2 ?? 0) > 0) continue; // already imported
    console.log(`  ${pname} #${f.get(r, "unit")}: ${bal > 0 ? "owes" : "credit"} $${Math.abs(bal).toFixed(2)}`);
    total += bal; n++;
    if (dry) continue;
    if (bal > 0) await db.from("charges").insert({ lease_id: leaseId, category: "RENT", description: "Opening balance from Buildium", amount: bal, due_date: asOf, source: "import:opening" });
    else await db.from("credits").insert({ lease_id: leaseId, category: "RENT", description: "Opening credit from Buildium", amount: -bal, credit_date: asOf, source: "import:opening" });
  }
  console.log(`\nDone${dry ? " (dry run)" : ""}: ${n} opening balances, net $${total.toFixed(2)}.`);
}

async function importLedger(db: SupabaseClient, path: string, dry: boolean) {
  const f = load(path);
  const missing = report("Ledger", f, ["date", "property", "unit", "type", "memo", "amount", "charge", "payment", "reference"]);
  if (!f.map.date || !f.map.property) throw new Error("Need at least Date and Property columns.");
  if (!f.map.amount && !(f.map.charge || f.map.payment)) throw new Error("Need an Amount column, or Charge/Payment columns.");
  void missing;
  const leaseCache = new Map<string, string | undefined>();
  const counts = { charge: 0, payment: 0, credit: 0, skipped: 0 };
  for (const r of f.rows) {
    const d = isoDate(f.get(r, "date")); const pname = f.get(r, "property");
    if (!d || !pname) continue;
    const k = norm(pname) + "|" + norm(f.get(r, "unit"));
    if (!leaseCache.has(k)) { const u = await findUnit(db, pname, f.get(r, "unit")); leaseCache.set(k, u && (await liveLease(db, u.id))); }
    const leaseId = leaseCache.get(k);
    if (!leaseId) { counts.skipped++; continue; }

    const type = f.get(r, "type").toLowerCase(); const memo = f.get(r, "memo") || f.get(r, "type") || "Imported";
    let amount = money(f.get(r, "amount")); let kind: "charge" | "payment" | "credit";
    const ch = money(f.get(r, "charge")), pay = money(f.get(r, "payment"));
    if (ch) { kind = "charge"; amount = ch; }
    else if (pay) { kind = /credit|concession|adjust/.test(type + memo.toLowerCase()) ? "credit" : "payment"; amount = pay; }
    else if (amount != null) {
      kind = /payment|receipt/.test(type) ? "payment" : /credit|concession|discount/.test(type) ? "credit" : amount < 0 ? "payment" : "charge";
      amount = Math.abs(amount);
    } else { counts.skipped++; continue; }
    if (!amount) { counts.skipped++; continue; }
    counts[kind]++;
    if (dry) continue;

    const category = /late/i.test(memo) ? "LATE_FEE" : /deposit/i.test(memo) ? "DEPOSIT" : /pet/i.test(memo) ? "PET_RENT"
      : /util|water|sewer|electric/i.test(memo) ? "UTILITY" : /court|filing|eviction/i.test(memo) ? "COURT_FEE"
      : /nsf|return/i.test(memo) ? "NSF_FEE" : /rent/i.test(memo) ? "RENT" : "OTHER";
    if (kind === "charge") await db.from("charges").insert({ lease_id: leaseId, category, description: memo, amount, due_date: d, source: "import" });
    else if (kind === "credit") await db.from("credits").insert({ lease_id: leaseId, category, description: memo, amount, credit_date: d, source: "import" });
    else await db.from("payments").insert({ lease_id: leaseId, amount, payment_date: d, method: "other", reference: f.get(r, "reference") || null, notes: memo, source: "import" });
  }
  console.log(`\nDone${dry ? " (dry run)" : ""}: ${counts.charge} charges, ${counts.payment} payments, ${counts.credit} credits, ${counts.skipped} rows skipped (no matching lease or amount).`);
}

// --------------------------------------------------------------------------- main
async function main() {
  const [cmd, path, ...rest] = process.argv.slice(2);
  const dry = rest.includes("--dry-run");
  const asOfIdx = rest.indexOf("--as-of");
  const asOf = asOfIdx >= 0 ? rest[asOfIdx + 1] : new Date().toISOString().slice(0, 10);
  if (!cmd || !path) {
    console.log("Usage: npm run import:buildium -- <rentroll|tenants|balances|ledger> <file.csv> [--dry-run] [--as-of YYYY-MM-DD]");
    process.exit(1);
  }
  const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
  if (cmd === "rentroll") await importRentRoll(db, path, dry);
  else if (cmd === "tenants") await importTenants(db, path, dry);
  else if (cmd === "balances") await importBalances(db, path, asOf, dry);
  else if (cmd === "ledger") await importLedger(db, path, dry);
  else throw new Error(`Unknown command ${cmd}`);
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
