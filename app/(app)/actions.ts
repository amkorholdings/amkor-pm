"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createHash, randomBytes } from "crypto";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { today } from "@/lib/format";
import { saveKb } from "@/lib/kb";
import { ensureUnitBankNumbers, increaseConfigured } from "@/lib/increase";
import { PLAID_PURPOSES, plaidConfigured, syncAllItems } from "@/lib/plaid";
import { matchDepositReceipts } from "@/lib/deposit-receipts";
import { supabaseAdmin } from "@/lib/supabase/admin";

const s = (f: FormData, k: string) => {
  const v = f.get(k);
  return v === null || String(v).trim() === "" ? null : String(v).trim();
};
const n = (f: FormData, k: string) => {
  const v = s(f, k);
  return v === null ? null : Number(v.replace(/[$,]/g, ""));
};

async function ctx() {
  const me = await requireStaff();
  return { sb: me.sb, actor: me.user.email ?? me.user.id };
}

function fail(path: string, msg: string): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(msg)}`);
}

// ---------------------------------------------------------------- properties
export async function saveProperty(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  const row = {
    name: s(f, "name")!, property_type: s(f, "property_type") ?? "mobile_home_community",
    address_line1: s(f, "address_line1"), city: s(f, "city"), state: s(f, "state"), zip: s(f, "zip"),
    description: s(f, "description"), notes: s(f, "notes"),
  };
  const q = id ? sb.from("properties").update(row).eq("id", id).select("id").single()
               : sb.from("properties").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) fail(id ? `/properties/${id}` : "/properties", error.message);
  await audit(actor, id ? "property.update" : "property.create", "properties", data.id, row);
  revalidatePath("/properties");
  redirect(`/properties/${data.id}`);
}

// ---------------------------------------------------------------- units
export async function saveUnit(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  const row = {
    property_id: s(f, "property_id")!, unit_number: s(f, "unit_number")!, address_line1: s(f, "address_line1"),
    beds: n(f, "beds"), baths: n(f, "baths"), sqft: n(f, "sqft"), year_built: n(f, "year_built"),
    market_rent: n(f, "market_rent"), deposit: n(f, "deposit"), status: s(f, "status") ?? "vacant",
    for_sale_price: n(f, "for_sale_price"), lot_rent: n(f, "lot_rent"),
    description: s(f, "description"), accessibility: s(f, "accessibility"),
    kind: s(f, "kind") ?? "home", listed: !!f.get("listed"), available_date: s(f, "available_date"), lease_term: s(f, "lease_term"),
    pets_allowed: f.get("pets_allowed") !== "no",
    amenities: (s(f, "amenities") ?? "").split(/,|\n/).map((x) => x.trim()).filter(Boolean),
  };
  const q = id ? sb.from("units").update(row).eq("id", id).select("id").single()
               : sb.from("units").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) fail(id ? `/units/${id}` : `/properties/${row.property_id}`, error.message);
  await audit(actor, id ? "unit.update" : "unit.create", "units", data.id, row);
  revalidatePath(`/properties/${row.property_id}`);
  redirect(`/units/${data.id}`);
}

// ---------------------------------------------------------------- tenants
export async function saveTenant(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  const row = {
    first_name: s(f, "first_name")!, last_name: s(f, "last_name") ?? "", email: s(f, "email"),
    phone: s(f, "phone"), alt_phone: s(f, "alt_phone"), preferred_language: s(f, "preferred_language") ?? "en",
    notes: s(f, "notes"),
  };
  const q = id ? sb.from("tenants").update(row).eq("id", id).select("id").single()
               : sb.from("tenants").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) fail(id ? `/tenants/${id}` : "/tenants", error.message);
  await audit(actor, id ? "tenant.update" : "tenant.create", "tenants", data.id, row);
  revalidatePath("/tenants");
  redirect(`/tenants/${data.id}`);
}

// ---------------------------------------------------------------- leases
export async function createLease(f: FormData) {
  const { sb, actor } = await ctx();
  const unitId = s(f, "unit_id")!;
  const back = `/units/${unitId}`;

  // Tenants: an existing tenant id and/or a new tenant typed in.
  const tenantIds: string[] = f.getAll("tenant_id").map(String).filter(Boolean);
  if (s(f, "new_first_name")) {
    const { data: t, error } = await sb.from("tenants").insert({
      first_name: s(f, "new_first_name")!, last_name: s(f, "new_last_name") ?? "",
      email: s(f, "new_email"), phone: s(f, "new_phone"),
    }).select("id").single();
    if (error) fail(back, error.message);
    tenantIds.push(t.id);
  }
  if (tenantIds.length === 0) fail(back, "Pick or add at least one tenant.");

  const lease = {
    unit_id: unitId, status: "active", start_date: s(f, "start_date")!, end_date: s(f, "end_date"),
    move_in_date: s(f, "move_in_date") ?? s(f, "start_date"),
    rent_amount: n(f, "rent_amount") ?? 0, rent_due_day: n(f, "rent_due_day") ?? 1, rent_frequency: s(f, "rent_frequency") ?? "monthly",
    deposit_amount: n(f, "deposit_amount") ?? 0, grace_days: n(f, "grace_days") ?? 5,
    late_fee_type: s(f, "late_fee_type") ?? "flat", late_fee_amount: n(f, "late_fee_amount") ?? 0,
    notes: s(f, "notes"), assistance: !!f.get("assistance"),
  };
  const { data: l, error } = await sb.from("leases").insert(lease).select("id").single();
  if (error) fail(back, error.message);

  await sb.from("lease_tenants").insert(tenantIds.map((tid, i) => ({ lease_id: l.id, tenant_id: tid, is_primary: i === 0 })));

  if (f.get("charge_deposit") && lease.deposit_amount > 0) {
    await sb.from("charges").insert({
      lease_id: l.id, category: "DEPOSIT", description: "Security deposit", amount: lease.deposit_amount,
      due_date: lease.start_date, source: "manual",
    });
  }
  const prorate = n(f, "prorated_first_month");
  if (prorate && prorate > 0) {
    await sb.from("charges").insert({
      lease_id: l.id, category: "RENT", description: "Prorated rent — first month", amount: prorate,
      due_date: lease.move_in_date, source: "manual",
    });
  }
  // Bring rent current through today.
  await sb.rpc("post_recurring_charges", { p_as_of: today(), p_days_ahead: 0 });

  await audit(actor, "lease.create", "leases", l.id, { ...lease, tenantIds });
  redirect(`/leases/${l.id}`);
}

export async function updateLeaseStatus(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "lease_id")!;
  const status = s(f, "status")!;
  const patch: Record<string, unknown> = { status };
  if (status === "ended") patch.move_out_date = s(f, "move_out_date") ?? today();
  const { data: l, error } = await sb.from("leases").update(patch).eq("id", id).select("unit_id").single();
  if (error) fail(`/leases/${id}`, error.message);
  if (status === "active") await sb.from("units").update({ status: "occupied" }).eq("id", l.unit_id);   // a draft lease going live
  if (status === "ended") {
    await sb.from("units").update({ status: "vacant" }).eq("id", l.unit_id);
    await sb.from("recurring_charges").update({ end_date: patch.move_out_date }).eq("lease_id", id).is("end_date", null);
  }
  await audit(actor, `lease.${status}`, "leases", id, patch);
  revalidatePath(`/leases/${id}`);
  redirect(`/leases/${id}`);
}

export async function saveRecurringCharge(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const row = {
    lease_id: leaseId, category: s(f, "category") ?? "OTHER", description: s(f, "description")!,
    amount: n(f, "amount")!, day_of_month: n(f, "day_of_month") ?? 1, frequency: s(f, "frequency") ?? "monthly",
    start_date: s(f, "start_date")!, end_date: s(f, "end_date"),
  };
  const { data, error } = await sb.from("recurring_charges").insert(row).select("id").single();
  if (error) fail(`/leases/${leaseId}`, error.message);
  await sb.rpc("post_recurring_charges", { p_as_of: today(), p_days_ahead: 0 });
  await audit(actor, "recurring.create", "recurring_charges", data.id, row);
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

export async function endRecurringCharge(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!;
  const leaseId = s(f, "lease_id")!;
  const end = today();
  await sb.from("recurring_charges").update({ end_date: end }).eq("id", id);
  await audit(actor, "recurring.end", "recurring_charges", id, { end_date: end });
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

// ---------------------------------------------------------------- money
export async function addCharge(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const row = {
    lease_id: leaseId, category: s(f, "category") ?? "OTHER", description: s(f, "description")!,
    amount: n(f, "amount")!, due_date: s(f, "due_date")!, source: "manual",
  };
  const { data, error } = await sb.from("charges").insert(row).select("id").single();
  if (error) fail(`/leases/${leaseId}`, error.message);
  await audit(actor, "charge.create", "charges", data.id, row);
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

export async function addCredit(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const row = {
    lease_id: leaseId, category: s(f, "category") ?? "RENT", description: s(f, "description")!,
    amount: n(f, "amount")!, credit_date: s(f, "credit_date")!, source: "manual",
  };
  const { data, error } = await sb.from("credits").insert(row).select("id").single();
  if (error) fail(`/leases/${leaseId}`, error.message);
  await audit(actor, "credit.create", "credits", data.id, row);
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

export async function addChargeOrCredit(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const type = s(f, "entry_type") ?? "charge";
  const entryDate = s(f, "entry_date")!;
  if (type === "credit") {
    const row = { lease_id: leaseId, category: s(f, "category") ?? "RENT", description: s(f, "description")!, amount: n(f, "amount")!, credit_date: entryDate, source: "manual" };
    const { data, error } = await sb.from("credits").insert(row).select("id").single();
    if (error) fail(`/leases/${leaseId}`, error.message);
    await audit(actor, "credit.create", "credits", data.id, row);
  } else {
    const row = { lease_id: leaseId, category: s(f, "category") ?? "OTHER", description: s(f, "description")!, amount: n(f, "amount")!, due_date: entryDate, source: "manual" };
    const { data, error } = await sb.from("charges").insert(row).select("id").single();
    if (error) fail(`/leases/${leaseId}`, error.message);
    await audit(actor, "charge.create", "charges", data.id, row);
  }
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

export async function recordPayment(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const row = {
    lease_id: leaseId, tenant_id: s(f, "tenant_id"), amount: n(f, "amount")!,
    payment_date: s(f, "payment_date")!, method: s(f, "method") ?? "other",
    reference: s(f, "reference"), notes: s(f, "notes"), source: "manual",
  };
  const { data, error } = await sb.from("payments").insert(row).select("id").single();
  if (error) fail(`/leases/${leaseId}`, error.message);
  await audit(actor, "payment.create", "payments", data.id, row);
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

const voidable = { charge: "charges", payment: "payments", credit: "credits" } as const;

export async function voidEntry(f: FormData) {
  const { sb, actor } = await ctx();
  const kind = s(f, "kind") as keyof typeof voidable;
  const id = s(f, "id")!;
  const leaseId = s(f, "lease_id")!;
  const table = voidable[kind];
  if (!table) fail(`/leases/${leaseId}`, "Can't void that entry.");
  const reason = s(f, "reason") ?? "Voided";
  const { error } = await sb.from(table).update({ voided_at: new Date().toISOString(), void_reason: reason }).eq("id", id);
  if (error) fail(`/leases/${leaseId}`, error.message);
  await audit(actor, `${kind}.void`, table, id, { reason });
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

export async function returnPayment(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!;
  const leaseId = s(f, "lease_id")!;
  const { error } = await sb.from("payments").update({ returned_at: new Date().toISOString() }).eq("id", id);
  if (error) fail(`/leases/${leaseId}`, error.message);
  const fee = n(f, "nsf_fee");
  if (fee && fee > 0) {
    await sb.from("charges").insert({
      lease_id: leaseId, category: "NSF_FEE", description: "Returned payment fee", amount: fee,
      due_date: today(), source: "manual",
    });
  }
  await audit(actor, "payment.returned", "payments", id, { nsf_fee: fee });
  revalidatePath(`/leases/${leaseId}`);
  redirect(`/leases/${leaseId}`);
}

// ---------------------------------------------------------------- settings
export async function runDailyNow() {
  const { sb, actor } = await ctx();
  const asOf = today();
  const ahead = Number(process.env.POST_CHARGES_DAYS_AHEAD ?? 0);
  const { data: posted } = await sb.rpc("post_recurring_charges", { p_as_of: asOf, p_days_ahead: ahead });
  const { data: fees } = await sb.rpc("assess_late_fees", { p_as_of: asOf });
  await audit(actor, "daily.run", undefined, null, { posted, fees });
  redirect(`/settings?message=${encodeURIComponent(`Posted ${posted ?? 0} recurring charges and ${fees ?? 0} late fees.`)}`);
}

export async function createApiKey(f: FormData) {
  const { sb, actor } = await ctx();
  const name = s(f, "name") ?? "Agent";
  const scopes = f.get("write") ? ["read", "write"] : ["read"];
  const key = "amk_" + randomBytes(24).toString("base64url");
  const key_hash = createHash("sha256").update(key).digest("hex");
  const { error } = await sb.from("api_keys").insert({ name, scopes, key_hash });
  if (error) fail("/settings", error.message);
  await audit(actor, "api_key.create", "api_keys", null, { name, scopes });
  redirect(`/settings?newkey=${encodeURIComponent(key)}&keyname=${encodeURIComponent(name)}`);
}

export async function revokeApiKey(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!;
  await sb.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  await audit(actor, "api_key.revoke", "api_keys", id);
  redirect("/settings");
}

// ---------------------------------------------------------------- listings & photos
export async function addPhotos(unitId: string, photos: { path: string; url: string; width?: number; height?: number }[]) {
  const { sb, actor } = await ctx();
  const { data: last } = await sb.from("unit_photos").select("sort_order").eq("unit_id", unitId).order("sort_order", { ascending: false }).limit(1).maybeSingle();
  let order = (last?.sort_order ?? -1) + 1;
  const rows = photos.map((p) => ({ unit_id: unitId, path: p.path, url: p.url, width: p.width ?? null, height: p.height ?? null, sort_order: order++ }));
  const { error } = await sb.from("unit_photos").insert(rows);
  if (error) return { error: error.message };
  await audit(actor, "photo.add", "units", unitId, { count: rows.length });
  revalidatePath(`/units/${unitId}`);
  return { ok: true };
}

export async function deletePhoto(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!;
  const unitId = s(f, "unit_id")!;
  const { data: ph } = await sb.from("unit_photos").select("path").eq("id", id).single();
  if (ph) await sb.storage.from("listing-photos").remove([ph.path]);
  await sb.from("unit_photos").delete().eq("id", id);
  await audit(actor, "photo.delete", "unit_photos", id);
  revalidatePath(`/units/${unitId}`);
  redirect(`/units/${unitId}`);
}

export async function movePhoto(f: FormData) {
  const { sb } = await ctx();
  const id = s(f, "id")!;
  const unitId = s(f, "unit_id")!;
  const dir = s(f, "dir") === "up" ? -1 : 1;
  const { data: all } = await sb.from("unit_photos").select("id, sort_order").eq("unit_id", unitId).order("sort_order");
  const list = all ?? [];
  const i = list.findIndex((p) => p.id === id);
  const j = i + dir;
  if (i >= 0 && j >= 0 && j < list.length) {
    await sb.from("unit_photos").update({ sort_order: j }).eq("id", list[i].id);
    await sb.from("unit_photos").update({ sort_order: i }).eq("id", list[j].id);
  }
  revalidatePath(`/units/${unitId}`);
  redirect(`/units/${unitId}`);
}

export async function savePhotoCaption(f: FormData) {
  const { sb } = await ctx();
  const id = s(f, "id")!;
  const unitId = s(f, "unit_id")!;
  await sb.from("unit_photos").update({ caption: s(f, "caption") }).eq("id", id);
  revalidatePath(`/units/${unitId}`);
  redirect(`/units/${unitId}`);
}

export async function saveUnitAccount(f: FormData) {
  const { sb, actor } = await ctx();
  const unitId = s(f, "unit_id")!;
  const number = s(f, "account_number");
  if (!number) {
    await sb.from("unit_payment_accounts").delete().eq("unit_id", unitId);
  } else {
    const row = { unit_id: unitId, account_number: number, institution: s(f, "institution") ?? "Truliant Federal Credit Union", account_name: s(f, "account_name") ?? "Amkor Holdings, LLC", notes: s(f, "notes"), updated_at: new Date().toISOString() };
    const { error } = await sb.from("unit_payment_accounts").upsert(row);
    if (error) fail(`/units/${unitId}`, error.message);
  }
  await audit(actor, "unit.account.save", "units", unitId, { set: !!number });
  revalidatePath(`/units/${unitId}`);
  redirect(`/units/${unitId}`);
}

export async function saveSettings(f: FormData) {
  const { sb, actor } = await ctx();
  const row = {
    company_name: s(f, "company_name") ?? "", company_city: s(f, "company_city") ?? "", company_state: s(f, "company_state") ?? "",
    website: s(f, "website") ?? "", contact_name: s(f, "contact_name") ?? "", contact_email: s(f, "contact_email") ?? "",
    contact_phone: s(f, "contact_phone") ?? "", apply_url: s(f, "apply_url") ?? "", income_form_url: s(f, "income_form_url") ?? "",
    listing_footer: s(f, "listing_footer") ?? "", default_lease_term: s(f, "default_lease_term") ?? "contactForDetails",
    pets_note: s(f, "pets_note") ?? "", cash_payment_note: s(f, "cash_payment_note") ?? "", updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) fail("/settings", error.message);
  await audit(actor, "settings.update", "settings", null, row);
  revalidatePath("/settings");
  redirect(`/settings?message=${encodeURIComponent("Settings saved.")}`);
}

// ---------------------------------------------------------------- cash payments (Increase + Western Union)
export async function saveCashSettings(f: FormData) {
  const { sb, actor } = await ctx();
  const env = s(f, "increase_environment");
  const row = {
    increase_environment: env === "sandbox" ? "sandbox" : "production",
    increase_operating_account_id: s(f, "increase_operating_account_id"),
    increase_trust_account_id: s(f, "increase_trust_account_id"),
    increase_bank_name: s(f, "increase_bank_name") ?? "Increase",
    western_union_note: s(f, "western_union_note") ?? "",
    shared_branch_note: s(f, "shared_branch_note") ?? "",
    cash_receipt_instructions: s(f, "cash_receipt_instructions") ?? "",
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) fail("/settings", error.message);
  await audit(actor, "settings.cash", "settings", null, { environment: row.increase_environment, operating: row.increase_operating_account_id, trust: row.increase_trust_account_id, bank: row.increase_bank_name });
  revalidatePath("/settings");
  revalidatePath("/portal/pay");
  redirect(`/settings?message=${encodeURIComponent("Cash payment settings saved.")}`);
}

// ---------------------------------------------------------------- bank feed (Plaid) + deposit receipts
export async function saveReceiptSettings(f: FormData) {
  const { sb, actor } = await ctx();
  const env = s(f, "plaid_environment");
  const max = n(f, "receipt_autopost_max");
  if (max === null || !Number.isFinite(max) || max < 0 || max > 1_000_000) fail("/settings", "Enter the highest amount to post automatically (0 or more).");
  const row = {
    plaid_environment: env === "sandbox" || env === "development" ? env : "production",
    receipt_autopost: !!f.get("receipt_autopost"),
    receipt_autopost_max: Math.round(max * 100) / 100,
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) fail("/settings", error.message);
  await audit(actor, "settings.receipts", "settings", null, row);
  revalidatePath("/settings");
  redirect(`/settings?message=${encodeURIComponent("Deposit receipt and bank feed settings saved.")}`);
}

export async function setBankAccountPurpose(f: FormData) {
  const { actor } = await ctx();
  const id = s(f, "id")!;
  const purpose = s(f, "purpose");
  if (!purpose || !(PLAID_PURPOSES as readonly string[]).includes(purpose)) fail("/settings", "Pick what this account is for.");
  const { error } = await supabaseAdmin().from("bank_accounts").update({ purpose, holds_security_deposits: purpose === "deposit_trust" }).eq("id", id);
  if (error) fail("/settings", error.message);
  await audit(actor, "bank_account.purpose", "bank_accounts", id, { purpose });
  revalidatePath("/settings");
  redirect(`/settings?message=${encodeURIComponent("Bank account updated.")}`);
}

export async function syncBankNow() {
  const { actor } = await ctx();
  if (!plaidConfigured()) fail("/settings", "Plaid isn't connected: add PLAID_CLIENT_ID and PLAID_SECRET in Vercel first.");
  let msg: string, isErr = false;
  try {
    const r = await syncAllItems();
    const m = await matchDepositReceipts();
    isErr = r.errors.length > 0;
    msg = `Synced ${r.items} bank login${r.items === 1 ? "" : "s"}: ${r.added} transactions pulled. Receipts checked ${m.checked}, verified ${m.verified}, not found ${m.notFound}.${r.errors.length ? ` Errors: ${r.errors.join("; ")}` : ""}`;
  } catch (e) {
    isErr = true; msg = e instanceof Error ? e.message : "Sync failed";
  }
  await audit(actor, "plaid.sync", "plaid_items", null, { msg });
  revalidatePath("/settings");
  redirect(`/settings?${isErr ? "error" : "message"}=${encodeURIComponent(msg)}`);
}

export async function createAllUnitBankNumbers() {
  const { sb, actor } = await ctx();
  if (!increaseConfigured()) fail("/settings", "Increase isn't connected: add INCREASE_API_KEY in Vercel first.");
  const { data: units, error } = await sb.from("units").select("id, unit_number, properties(name)").order("unit_number");
  if (error) fail("/settings", error.message);
  let created = 0, skipped = 0;
  const errors: string[] = [];
  for (const u of (units ?? []) as unknown as { id: string; unit_number: string; properties: { name: string } }[]) {
    try {
      const r = await ensureUnitBankNumbers(u.id);
      created += r.created.length; skipped += r.skipped.length;
    } catch (e) {
      errors.push(`${u.properties?.name} #${u.unit_number}: ${(e as Error).message}`);
      if (errors.length >= 3) break; // the same problem (key, account) usually hits every unit
    }
  }
  await audit(actor, "increase.numbers.create_all", "units", null, { created, skipped, errors });
  revalidatePath("/settings");
  const msg = `Created ${created} account number${created === 1 ? "" : "s"}, skipped ${skipped} (already there or no trust account).${errors.length ? ` Stopped on errors: ${errors.join("; ")}` : ""}`;
  redirect(`/settings?${errors.length ? "error" : "message"}=${encodeURIComponent(msg)}`);
}

export async function createUnitBankNumbers(f: FormData) {
  const { actor } = await ctx();
  const unitId = s(f, "unit_id")!;
  try {
    const r = await ensureUnitBankNumbers(unitId);
    await audit(actor, "increase.numbers.create", "units", unitId, r);
  } catch (e) {
    fail(`/units/${unitId}`, (e as Error).message);
  }
  revalidatePath(`/units/${unitId}`);
  redirect(`/units/${unitId}`);
}

// ---------------------------------------------------------------- tenant portal access
export async function invitePortal(f: FormData) {
  const { sb, actor } = await ctx();
  const tenantId = s(f, "tenant_id")!;
  const { data: t } = await sb.from("tenants").select("id, first_name, last_name, email").eq("id", tenantId).single();
  if (!t?.email) fail(`/tenants/${tenantId}`, "Add an email address first.");
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const { error } = await supabaseAdmin().auth.admin.inviteUserByEmail(t.email, {
    data: { tenant_id: t.id, full_name: `${t.first_name} ${t.last_name}`.trim(), role: "tenant" },
    redirectTo: `${origin}/auth/finish?next=/portal/welcome`,
  });
  if (error) fail(`/tenants/${tenantId}`, `Invite failed: ${error.message}`);
  await audit(actor, "portal.invite", "tenants", t.id, { email: t.email });
  redirect(`/tenants/${tenantId}?message=${encodeURIComponent(`Invite sent to ${t.email}.`)}`);
}

export async function linkPortalUser(f: FormData) {
  const { sb, actor } = await ctx();
  const tenantId = s(f, "tenant_id")!;
  const userId = s(f, "user_id");
  if (userId) {
    const { error } = await sb.from("profiles").update({ tenant_id: tenantId, role: "tenant" }).eq("id", userId);
    if (error) fail(`/tenants/${tenantId}`, error.message);
  }
  const unlink = s(f, "unlink_user_id");
  if (unlink) await sb.from("profiles").update({ tenant_id: null }).eq("id", unlink);
  await audit(actor, "portal.link", "tenants", tenantId, { userId, unlink });
  revalidatePath(`/tenants/${tenantId}`);
  redirect(`/tenants/${tenantId}`);
}

// ---------------------------------------------------------------- team
export async function setUserRole(f: FormData) {
  const me = await requireStaff();
  if (me.profile?.role !== "manager") fail("/settings", "Only the manager can change roles.");
  const userId = s(f, "user_id")!;
  const role = s(f, "role")!;
  if (!["manager", "staff", "tenant", "owner"].includes(role)) fail("/settings", "Unknown role.");
  if (userId === me.user.id && role !== "manager") fail("/settings", "You can't remove your own manager role.");
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const { error } = await supabaseAdmin().from("profiles").upsert({ id: userId, role });
  if (error) fail("/settings", error.message);
  await audit(me.user.email ?? me.user.id, "user.role", "profiles", userId, { role });
  redirect(`/settings?message=${encodeURIComponent("Role updated.")}`);
}

export async function inviteStaff(f: FormData) {
  const me = await requireStaff();
  if (me.profile?.role !== "manager") fail("/settings", "Only the manager can invite staff.");
  const email = s(f, "email");
  if (!email) fail("/settings", "Enter an email address.");
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? "";
  const { error } = await supabaseAdmin().auth.admin.inviteUserByEmail(email, {
    data: { role: "staff", full_name: s(f, "full_name") ?? email },
    redirectTo: `${origin}/auth/finish?next=/account/password`,
  });
  if (error) fail("/settings", `Invite failed: ${error.message}`);
  await audit(me.user.email ?? me.user.id, "staff.invite", "profiles", null, { email });
  redirect(`/settings?message=${encodeURIComponent(`Invite sent to ${email}.`)}`);
}

// ---------------------------------------------------------------- collections
export async function updateCollection(f: FormData) {
  const { sb, actor } = await ctx();
  const leaseId = s(f, "lease_id")!;
  const stage = s(f, "stage") ?? "none";
  const note = s(f, "note");
  const promise = s(f, "promise_date");
  const { error } = await sb.from("leases").update({ collection_stage: stage, collection_note: note, promise_date: promise, last_contact_at: new Date().toISOString() }).eq("id", leaseId);
  if (error) fail("/collections", error.message);
  await sb.from("collection_log").insert({ lease_id: leaseId, actor, stage, note });
  await audit(actor, "collection.update", "leases", leaseId, { stage, note, promise });
  revalidatePath("/collections");
  redirect("/collections");
}

// ---------------------------------------------------------------- tenant logins without email
function tempPassword() {
  const words = ["cedar", "maple", "river", "sunny", "ridge", "brook", "pine", "lake", "stone", "meadow"];
  const w = words[Math.floor(Math.random() * words.length)];
  return `${w[0].toUpperCase()}${w.slice(1)}-${Math.floor(1000 + Math.random() * 9000)}`;
}

/** Creates (or resets) a portal login for a tenant with a temporary password the office texts them. No email needed. */
export async function createPortalLogin(f: FormData) {
  const { sb, actor } = await ctx();
  const tenantId = s(f, "tenant_id")!;
  const { data: t } = await sb.from("tenants").select("id, first_name, last_name, email, phone").eq("id", tenantId).single();
  if (!t) fail("/tenants", "Tenant not found.");
  const { supabaseAdmin } = await import("@/lib/supabase/admin");
  const admin = supabaseAdmin();
  // Login email: the tenant's real email, or a placeholder built from their phone number if they have none.
  const digits = (t.phone ?? "").replace(/\D/g, "");
  const email = t.email?.trim() || (digits ? `${digits}@portal.amkorholdings.com` : null);
  if (!email) fail(`/tenants/${tenantId}`, "Add an email or phone number for this tenant first.");
  const password = tempPassword();
  const { data: existing } = await admin.from("profiles").select("id").eq("tenant_id", tenantId).limit(1).maybeSingle();
  let userId = existing?.id as string | undefined;
  if (userId) {
    const { error } = await admin.auth.admin.updateUserById(userId, { password, user_metadata: { temp_password: true } });
    if (error) fail(`/tenants/${tenantId}`, error.message);
  } else {
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { tenant_id: tenantId, full_name: `${t.first_name} ${t.last_name}`.trim(), role: "tenant", temp_password: true },
    });
    if (error) {
      // The address may already have a login (e.g. the tenant signed up themselves): link it instead.
      const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
      const u = list?.users.find((x) => x.email?.toLowerCase() === email.toLowerCase());
      if (!u) fail(`/tenants/${tenantId}`, error.message);
      userId = u.id;
      await admin.auth.admin.updateUserById(userId, { password, user_metadata: { temp_password: true } });
    } else userId = created.user.id;
    await admin.from("profiles").upsert({ id: userId, role: "tenant", tenant_id: tenantId, full_name: `${t.first_name} ${t.last_name}`.trim() });
  }
  await audit(actor, "portal.login.create", "tenants", tenantId, { email });
  const loginUrl = `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/login`;
  const msg = `Hi ${t.first_name}, your Amkor Holdings resident portal is ready. Sign in at ${loginUrl} with email ${email} and temporary password ${password}. You'll be asked to choose your own password.`;
  redirect(`/tenants/${tenantId}?message=${encodeURIComponent(msg)}`);
}

// ---------------------------------------------------------------- communications hub
export async function resolveAttention(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!; const status = s(f, "status") ?? "done"; const note = s(f, "resolution");
  const me = await requireStaff();
  const patch = status === "snoozed"
    ? { status, snoozed_until: new Date(Date.now() + 24 * 3600 * 1000).toISOString() }
    : status === "open" ? { status, snoozed_until: null, resolved_at: null, resolved_by: null }
    : { status: "done", resolved_at: new Date().toISOString(), resolved_by: me.user.id, resolution: note };
  const { error } = await sb.from("attention_items").update(patch).eq("id", id);
  if (error) fail("/communications", error.message);
  await audit(actor, `attention.${status}`, "attention_items", id, { note });
  revalidatePath("/communications");
}

export async function assignAttention(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!; const to = s(f, "assigned_to");
  await sb.from("attention_items").update({ assigned_to: to || null }).eq("id", id);
  await audit(actor, "attention.assign", "attention_items", id, { assigned_to: to });
  revalidatePath("/communications");
}

/** An instruction for the agents, written from the Communications tab (replaces replying to notification texts). */
export async function sendAgentUpdate(f: FormData) {
  const { sb, actor } = await ctx();
  const me = await requireStaff();
  const body = s(f, "body"); if (!body) fail("/communications", "Write the update first.");
  const row = { created_by: me.user.id, author_name: me.profile?.full_name ?? actor, agent: s(f, "agent") ?? "all", thread_key: s(f, "thread_key"), attention_id: s(f, "attention_id"), body };
  const { data, error } = await sb.from("agent_updates").insert(row).select("id").single();
  if (error) fail("/communications", error.message);
  // Keep the instruction in the timeline too, so it shows next to the conversation it was about.
  await sb.from("communications").insert({ provider: "manual", channel: "note", direction: "internal", agent: row.author_name, body: `Update for ${row.agent}: ${body}`, thread_key: row.thread_key });
  if (row.attention_id && f.get("resolve")) await sb.from("attention_items").update({ status: "done", resolved_at: new Date().toISOString(), resolved_by: me.user.id, resolution: body }).eq("id", row.attention_id);
  await audit(actor, "agent_update.create", "agent_updates", data.id, row);
  const { deliverAgentUpdates } = await import("@/lib/comms");
  await deliverAgentUpdates();
  revalidatePath("/communications");
  redirect(`/communications?message=${encodeURIComponent("Sent to the agents.")}`);
}

export async function addCommNote(f: FormData) {
  const { sb, actor } = await ctx();
  const me = await requireStaff();
  const body = s(f, "body"); const tenantId = s(f, "tenant_id"); const threadKey = s(f, "thread_key");
  if (!body) fail(`/tenants/${tenantId}`, "Write the note first.");
  await sb.from("communications").insert({ provider: "manual", channel: "note", direction: "internal", agent: me.profile?.full_name ?? actor, body, tenant_id: tenantId, thread_key: threadKey });
  await audit(actor, "comm.note", "communications", null, { tenant_id: tenantId });
  revalidatePath(`/tenants/${tenantId}`); revalidatePath("/communications");
}

export async function saveCommsSettings(f: FormData) {
  const { sb, actor } = await ctx();
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  // Only fields present in the submitted form are changed (the Communications and Notifications cards are separate forms).
  for (const k of ["agent_update_webhook", "quo_webhook_key", "retell_webhook_key", "make_prospect_webhook", "make_kb_webhook", "digest_webhook"]) {
    if (f.has(k)) row[k] = s(f, k) ?? "";
  }
  if (f.has("notify_mode")) {
    const m = s(f, "notify_mode") ?? "digest";
    row.notify_mode = ["digest", "immediate", "off"].includes(m) ? m : "digest";
  }
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) fail("/settings", error.message);
  await audit(actor, "settings.comms", "settings", null, { agent_update_webhook: row.agent_update_webhook, notify_mode: row.notify_mode });
  revalidatePath("/settings");
  redirect(`/settings?message=${encodeURIComponent("Settings saved.")}`);
}

// ---------------------------------------------------------------- past tenants
export async function archiveTenant(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!; const archive = f.get("archive") !== "0";
  const back = `/tenants/${id}`;
  if (archive) {
    const { data: lts } = await sb.from("lease_tenants").select("leases(status)").eq("tenant_id", id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const live = (lts ?? []).some((x: any) => ["active", "eviction"].includes(x.leases?.status));
    if (live) fail(back, "This tenant has an active or eviction lease. End the lease before archiving.");
  }
  const { error } = await sb.from("tenants").update({ archived_at: archive ? new Date().toISOString() : null }).eq("id", id);
  if (error) fail(back, error.message);
  await audit(actor, archive ? "tenant.archive" : "tenant.unarchive", "tenants", id, null);
  revalidatePath("/tenants"); revalidatePath(back);
  redirect(`${archive ? "/tenants?archived=1" : "/tenants"}${archive ? "&" : "?"}message=${encodeURIComponent(archive ? "Tenant moved to past tenants." : "Tenant restored to current tenants.")}`);
}

// ---------------------------------------------------------------- maintenance
const CATS = ["plumbing", "electrical", "hvac", "appliance", "structural", "pest", "yard", "other"];
const PRIOS = ["emergency", "high", "normal", "low"];
const MSTATUS = ["new", "assigned", "in_progress", "waiting_parts", "done", "cancelled"];
const pick = (v: string | null, allowed: string[], dflt: string) => (v && allowed.includes(v) ? v : dflt);

export async function createMaintenance(f: FormData) {
  const { sb, actor } = await ctx();
  const title = s(f, "title"); if (!title) fail("/maintenance/new", "Give the request a title.");
  const unitId = s(f, "unit_id");
  let propertyId: string | null = null; let tenantId = s(f, "tenant_id");
  if (unitId) {
    const { data: u } = await sb.from("units").select("property_id").eq("id", unitId).single();
    propertyId = u?.property_id ?? null;
    if (!tenantId) {
      const { data: rr } = await sb.from("rent_roll").select("lease_id").eq("unit_id", unitId).not("lease_id", "is", null).limit(1).maybeSingle();
      if (rr?.lease_id) {
        const { data: lt } = await sb.from("lease_tenants").select("tenant_id").eq("lease_id", rr.lease_id).order("is_primary", { ascending: false }).limit(1).maybeSingle();
        tenantId = lt?.tenant_id ?? null;
      }
    }
  }
  const row = {
    unit_id: unitId, property_id: propertyId, tenant_id: tenantId, title, description: s(f, "description"),
    category: pick(s(f, "category"), CATS, "other"), priority: pick(s(f, "priority"), PRIOS, "normal"),
    reported_via: s(f, "reported_via") ?? "staff", scheduled_for: s(f, "scheduled_for"),
  };
  const { data, error } = await sb.from("maintenance_requests").insert(row).select("id").single();
  if (error) fail("/maintenance/new", error.message);
  await audit(actor, "maintenance.create", "maintenance_requests", data.id, row);
  revalidatePath("/maintenance"); revalidatePath("/");
  redirect(`/maintenance/${data.id}?message=${encodeURIComponent("Request logged.")}`);
}

export async function updateMaintenance(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!; const back = `/maintenance/${id}`;
  const status = pick(s(f, "status"), MSTATUS, "new");
  const { data: cur } = await sb.from("maintenance_requests").select("status, completed_at").eq("id", id).single();
  const row = {
    status, priority: pick(s(f, "priority"), PRIOS, "normal"), category: pick(s(f, "category"), CATS, "other"),
    vendor_id: s(f, "vendor_id"), assigned_to: s(f, "assigned_to"), scheduled_for: s(f, "scheduled_for"),
    cost: n(f, "cost"), paid_by: pick(s(f, "paid_by"), ["owner", "tenant"], "owner"),
    completed_at: status === "done" ? (cur?.completed_at ?? new Date().toISOString()) : null,
  };
  if (row.cost !== null && Number.isNaN(row.cost)) fail(back, "Cost must be a number.");
  const { error } = await sb.from("maintenance_requests").update(row).eq("id", id);
  if (error) fail(back, error.message);
  await audit(actor, "maintenance.update", "maintenance_requests", id, row);
  revalidatePath("/maintenance"); revalidatePath(back); revalidatePath("/");
  redirect(`${back}?message=${encodeURIComponent("Saved.")}`);
}

export async function addMaintenanceNote(f: FormData) {
  const { sb, actor } = await ctx();
  const me = await requireStaff();
  const id = s(f, "request_id")!; const body = s(f, "body");
  if (!body) fail(`/maintenance/${id}`, "Write the note first.");
  const { error } = await sb.from("maintenance_notes").insert({ request_id: id, author: me.profile?.full_name ?? actor, body });
  if (error) fail(`/maintenance/${id}`, error.message);
  await audit(actor, "maintenance.note", "maintenance_requests", id, { body });
  revalidatePath(`/maintenance/${id}`);
}

export async function saveVendor(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id");
  const name = s(f, "name"); if (!name) fail("/maintenance/vendors", "Vendor name is required.");
  const row = {
    name, trade: s(f, "trade"), phone: s(f, "phone"), email: s(f, "email"), address: s(f, "address"), notes: s(f, "notes"),
    is_1099: !!f.get("is_1099"), w9_on_file: !!f.get("w9_on_file"), active: !f.get("inactive"),
  };
  const q = id ? sb.from("vendors").update(row).eq("id", id).select("id").single() : sb.from("vendors").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) fail("/maintenance/vendors", error.message);
  await audit(actor, id ? "vendor.update" : "vendor.create", "vendors", data.id, row);
  revalidatePath("/maintenance/vendors");
  redirect(`/maintenance/vendors?message=${encodeURIComponent(id ? "Vendor saved." : "Vendor added.")}`);
}

// ---------------------------------------------------------------- tasks
export async function createTask(f: FormData) {
  const { sb, actor } = await ctx();
  const me = await requireStaff();
  const title = s(f, "title"); if (!title) fail("/tasks", "Give the task a title.");
  const row = {
    title, detail: s(f, "detail"), due_date: s(f, "due_date"), priority: pick(s(f, "priority"), ["high", "normal", "low"], "normal"),
    assigned_to: s(f, "assigned_to"), source: "manual", created_by: me.user.id,
  };
  const { data, error } = await sb.from("tasks").insert(row).select("id").single();
  if (error) fail("/tasks", error.message);
  await audit(actor, "task.create", "tasks", data.id, row);
  revalidatePath("/tasks"); revalidatePath("/"); revalidatePath("/calendar");
  redirect(`/tasks?message=${encodeURIComponent("Task added.")}`);
}

export async function setTaskDone(f: FormData) {
  const { sb, actor } = await ctx();
  const id = s(f, "id")!; const done = f.get("done") !== "0";
  const { error } = await sb.from("tasks").update({ status: done ? "done" : "open", completed_at: done ? new Date().toISOString() : null }).eq("id", id);
  if (error) fail("/tasks", error.message);
  await audit(actor, done ? "task.done" : "task.reopen", "tasks", id, null);
  revalidatePath("/tasks"); revalidatePath("/"); revalidatePath("/calendar");
}

// ---------------------------------------------------------------- applicants → lease
/**
 * "Generate lease" on an approved applicant with agreed move-in terms. Creates the tenant (if new), a DRAFT lease,
 * every move-in charge per the KB move-in money rule, and recurring pet/lot rent. The lease becomes active when signed.
 */
export async function generateLeaseFromProspect(f: FormData) {
  const { sb, actor } = await ctx();
  const { moveInCharges, recurringStart } = await import("@/lib/move-in");
  const pid = s(f, "prospect_id")!;
  const back = `/leasing/applicants/${pid}`;
  const { data: p, error: e0 } = await sb.from("prospects").select("*").eq("id", pid).single();
  if (e0 || !p) fail("/leasing/applicants", e0?.message ?? "Applicant not found");
  if (p.lease_id) fail(back, "This applicant already has a lease.");
  if (p.pm_status !== "approved") fail(back, "Approve the applicant first.");
  const t = (p.terms ?? {}) as Record<string, unknown>;
  const unitId = String(t.unit_id ?? "");
  const rent = Number(t.rent ?? 0); const moveIn = String(t.move_in_date ?? "");
  if (!unitId || !(rent > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(moveIn)) fail(back, "Save the move-in terms (unit, rent and move-in date) first.");
  const { data: live } = await sb.from("leases").select("id").eq("unit_id", unitId).in("status", ["active", "eviction", "draft"]).maybeSingle();
  if (live) fail(back, "That unit already has a live or draft lease.");

  const terms = {
    rent, deposit: t.deposit != null ? Number(t.deposit) : rent * 2, move_in_date: moveIn,
    pet_fee: Number(t.pet_fee ?? 0) || null, pet_rent: Number(t.pet_rent ?? 0) || null,
    prepaid_months: Number(t.prepaid_months ?? 0) || null, lot_rent: Number(t.lot_rent ?? 0) || null,
  };
  const lines = moveInCharges(terms);
  const termMonths = Number(t.term_months ?? 12) || 12;
  const startDay = Number(moveIn.split("-")[2]);
  // Leases are dated the 1st whenever possible (KB: "the lease is dated the 1st of the month whenever the home is vacant").
  const start = startDay === 1 ? moveIn : moveIn;
  const [sy, sm] = start.split("-").map(Number);
  const endD = new Date(Date.UTC(sy, sm - 1 + termMonths, 0));          // last day of the final month
  const end = `${endD.getUTCFullYear()}-${String(endD.getUTCMonth() + 1).padStart(2, "0")}-${String(endD.getUTCDate()).padStart(2, "0")}`;

  // Tenant
  let tenantId = p.tenant_id as string | null;
  if (!tenantId) {
    const { data: tn, error: e1 } = await sb.from("tenants").insert({
      first_name: p.first_name ?? "Applicant", last_name: p.last_name ?? "", email: p.email, phone: p.phone,
      preferred_language: (p.preferred_language ?? "en").toLowerCase().startsWith("es") ? "es" : "en",
      notes: `From applicant record ${p.applicant_id}`,
    }).select("id").single();
    if (e1) fail(back, e1.message);
    tenantId = tn.id;
  }

  const lease = {
    unit_id: unitId, status: "draft", start_date: start, end_date: end, move_in_date: moveIn,
    rent_amount: rent, rent_due_day: 1, rent_frequency: String(t.rent_frequency ?? "monthly"),
    deposit_amount: terms.deposit, grace_days: 5, late_fee_type: "percent", late_fee_amount: 5,
    assistance: !!t.assistance, assistance_agency: (t.assistance_agency as string) || null, term_months: termMonths,
    notes: `Generated from applicant ${p.applicant_id}${t.notes ? ` — ${t.notes}` : ""}`,
  };
  const { data: l, error: e2 } = await sb.from("leases").insert(lease).select("id").single();
  if (e2) fail(back, e2.message);
  await sb.from("lease_tenants").insert({ lease_id: l.id, tenant_id: tenantId, is_primary: true });

  // The rent rule the trigger created starts at the lease start; move it past the month(s) covered by the one-time lines.
  const rs = recurringStart(moveIn);
  await sb.from("recurring_charges").update({ start_date: rs }).eq("lease_id", l.id).eq("category", "RENT");
  const rules: { lease_id: string; category: string; description: string; amount: number; day_of_month: number; start_date: string; end_date: string; frequency: string }[] = [];
  if (terms.pet_rent) rules.push({ lease_id: l.id, category: "PET_RENT", description: "Pet rent", amount: terms.pet_rent, day_of_month: 1, start_date: rs, end_date: end, frequency: "monthly" });
  if (terms.lot_rent) rules.push({ lease_id: l.id, category: "LOT_RENT", description: "Lot rent", amount: terms.lot_rent, day_of_month: 1, start_date: rs, end_date: end, frequency: "monthly" });
  if (rules.length) await sb.from("recurring_charges").insert(rules);

  const { error: e3 } = await sb.from("charges").insert(lines.map((c) => ({ lease_id: l.id, ...c, source: "move_in" })));
  if (e3) fail(back, e3.message);

  await sb.from("prospects").update({ lease_id: l.id, tenant_id: tenantId, unit_id: unitId }).eq("id", pid);
  await audit(actor, "lease.generate", "leases", l.id, { prospect_id: pid, terms, lines });
  // Send the lease documents for e-signature (best effort: never blocks lease creation; staff can resend from the lease page).
  let sentNote = "";
  try {
    const { sendLeaseEsign, docusealConfigured } = await import("@/lib/docuseal");
    if (docusealConfigured()) {
      const r = await sendLeaseEsign(l.id, undefined, actor);
      sentNote = r.ok ? "&esign=sent" : "&esign=failed";
    }
  } catch { sentNote = "&esign=failed"; }
  revalidatePath("/leasing/applicants");
  redirect(`/leases/${l.id}?generated=1${sentNote}`);
}

// ================================================================= stage 2
const PROSPECT_PATHS = (id: string) => { revalidatePath("/leasing/prospects"); revalidatePath("/leasing/applicants"); revalidatePath(`/leasing/prospects/${id}`); revalidatePath(`/leasing/applicants/${id}`); };

async function staffCtx() {
  const me = await requireStaff();
  return { sb: me.sb, actor: me.user.email ?? me.user.id, userId: me.user.id };
}

async function resolveProspectAttention(sb: Awaited<ReturnType<typeof requireStaff>>["sb"], id: string, userId: string) {
  await sb.from("attention_items").update({
    status: "done", resolved_at: new Date().toISOString(), resolved_by: userId, resolution: "Handled from applicant page",
  }).eq("link", `/leasing/prospects/${id}`).neq("status", "done");
}

// ---------------------------------------------------------------- prospects
export async function setProspectStatus(f: FormData) {
  const { sb, actor, userId } = await staffCtx();
  const id = s(f, "id")!; const back = `/leasing/prospects/${id}`;
  const st = s(f, "pm_status");
  if (st && !["approved", "declined", "on_hold"].includes(st)) fail(back, "Invalid status.");
  const notes = s(f, "pm_notes");
  const { data: p, error: e0 } = await sb.from("prospects").select("applicant_id, human_review_required, reviewed_at").eq("id", id).single();
  if (e0 || !p) fail(back, e0?.message ?? "Not found");
  const now = new Date().toISOString();
  const patch: Record<string, unknown> = { pm_status: st, pm_status_at: st ? now : null, pm_status_by: st ? actor : null, pm_notes: notes };
  const reviewOpen = p.human_review_required && !p.reviewed_at;
  if (reviewOpen) patch.reviewed_at = now;
  const { error } = await sb.from("prospects").update(patch).eq("id", id);
  if (error) fail(back, error.message);
  await resolveProspectAttention(sb, id, userId);
  await audit(actor, "prospect.status", "prospects", id, { pm_status: st, pm_notes: notes });
  const { makeConfigured, patchRecord, APPLICANTS_STORE } = await import("@/lib/make");
  if (makeConfigured()) {
    try {
      // Only fields that exist in the Make data structure (286720).
      await patchRecord(APPLICANTS_STORE, p.applicant_id, {
        human_review_required: false, updated_at: now,
        ...(st === "approved" ? { lead_stage: "Approved", next_action: `Approved by the property manager${notes ? ` — ${notes}` : ""}. Agree move-in terms, then the lease is generated in amkor-pm.` }
          : st === "declined" ? { lead_stage: "Declined", declined_at: now, decline_reason: notes ?? "Declined by the property manager" }
          : st === "on_hold" ? { next_action: `On hold per the property manager${notes ? ` — ${notes}` : ""}.` } : {}),
      });
    } catch { /* best effort — the next sync shows the Make state */ }
  }
  const { data: stg } = await sb.from("settings").select("make_prospect_webhook").eq("id", 1).single();
  const hook = (stg?.make_prospect_webhook ?? "").trim();
  if (hook) {
    try {
      await fetch(hook, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ applicant_id: p.applicant_id, pm_status: st, pm_notes: notes, reviewed: true }), signal: AbortSignal.timeout(5000),
      });
    } catch { /* ignore webhook failures */ }
  }
  PROSPECT_PATHS(id); revalidatePath("/communications");
  redirect(`${back}?message=${encodeURIComponent("Saved.")}`);
}

export async function markProspectReviewed(f: FormData) {
  const { sb, actor, userId } = await staffCtx();
  const id = s(f, "id")!; const back = `/leasing/prospects/${id}`;
  const { error } = await sb.from("prospects").update({ reviewed_at: new Date().toISOString() }).eq("id", id);
  if (error) fail(back, error.message);
  await resolveProspectAttention(sb, id, userId);
  await audit(actor, "prospect.reviewed", "prospects", id, null);
  PROSPECT_PATHS(id); revalidatePath("/communications");
  redirect(`${back}?message=${encodeURIComponent("Marked reviewed.")}`);
}

export async function addProspectNote(f: FormData) {
  const { sb, actor } = await staffCtx();
  const id = s(f, "id")!; const back = `/leasing/prospects/${id}`;
  const note = s(f, "note");
  if (!note) fail(back, "Write a note first.");
  const { data: p, error: e0 } = await sb.from("prospects").select("pm_notes").eq("id", id).single();
  if (e0 || !p) fail(back, e0?.message ?? "Not found");
  const line = `[${today()} ${actor}] ${note}`;
  const { error } = await sb.from("prospects").update({ pm_notes: p.pm_notes ? `${line}\n${p.pm_notes}` : line }).eq("id", id);
  if (error) fail(back, error.message);
  await audit(actor, "prospect.note", "prospects", id, { note });
  PROSPECT_PATHS(id);
  redirect(back);
}

export async function saveProspectTerms(f: FormData) {
  const { sb, actor } = await staffCtx();
  const id = s(f, "id")!; const back = `/leasing/prospects/${id}`;
  const num = (k: string) => { const v = n(f, k); return v != null && Number.isFinite(v) && v >= 0 ? v : null; };
  const unitId = s(f, "unit_id");
  let rent = num("rent");
  if (unitId && rent == null) {
    const { data: u } = await sb.from("units").select("market_rent").eq("id", unitId).single();
    if (u?.market_rent != null) rent = Number(u.market_rent);
  }
  const moveIn = s(f, "move_in_date");
  if (moveIn && !/^\d{4}-\d{2}-\d{2}$/.test(moveIn)) fail(back, "Move-in date must be a valid date.");
  const freq = s(f, "rent_frequency");
  const raw: Record<string, unknown> = {
    unit_id: unitId, rent, deposit: num("deposit"), move_in_date: moveIn, term_months: num("term_months") ?? 12,
    rent_frequency: freq && ["weekly", "monthly", "quarterly", "yearly"].includes(freq) ? freq : "monthly",
    pet_fee: num("pet_fee"), pet_rent: num("pet_rent"), lot_rent: num("lot_rent"), prepaid_months: num("prepaid_months"),
    assistance: f.get("assistance") ? true : null, assistance_agency: s(f, "assistance_agency"), notes: s(f, "notes"),
  };
  const terms: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) if (v !== null && v !== undefined && v !== "") terms[k] = v;
  const { error } = await sb.from("prospects").update({ terms, terms_agreed_at: new Date().toISOString(), unit_id: unitId }).eq("id", id);
  if (error) fail(back, error.message);
  await audit(actor, "prospect.terms", "prospects", id, terms);
  PROSPECT_PATHS(id);
  redirect(`${back}?message=${encodeURIComponent("Move-in terms saved.")}`);
}

// ---------------------------------------------------------------- owners
export async function saveOwner(f: FormData) {
  const { sb, actor } = await staffCtx();
  const id = s(f, "id");
  const back = id ? `/owners/${id}` : "/owners";
  const name = s(f, "name");
  if (!name) fail(back, "Owner name is required.");
  const et = s(f, "entity_type") ?? "individual", pm = s(f, "payout_method") ?? "none";
  const row = {
    name, entity_type: ["individual", "llc", "trust", "other"].includes(et) ? et : "individual",
    email: s(f, "email"), phone: s(f, "phone"), mailing_address: s(f, "mailing_address"), statement_email: s(f, "statement_email"),
    payout_method: ["none", "stripe_connect", "check", "manual_ach"].includes(pm) ? pm : "none",
    stripe_account_id: s(f, "stripe_account_id"), tax_form_on_file: !!f.get("tax_form_on_file"), notes: s(f, "notes"),
    active: id ? !!f.get("active") : true,
  };
  const q = id ? sb.from("owners").update(row).eq("id", id).select("id").single() : sb.from("owners").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) fail(back, error.message);
  await audit(actor, id ? "owner.update" : "owner.create", "owners", data.id, row);
  revalidatePath("/owners"); revalidatePath(`/owners/${data.id}`);
  redirect(`/owners/${data.id}`);
}

export async function addUnitOwner(f: FormData) {
  const { sb, actor } = await staffCtx();
  const ownerId = s(f, "owner_id")!; const back = `/owners/${ownerId}`;
  const unitId = s(f, "unit_id");
  const pct = n(f, "percent");
  if (!unitId) fail(back, "Pick a unit.");
  if (pct == null || !Number.isFinite(pct) || pct <= 0 || pct > 100) fail(back, "Percent must be between 0 and 100.");
  const row = { owner_id: ownerId, unit_id: unitId, percent: pct, start_date: s(f, "start_date") ?? today(), notes: s(f, "notes") };
  const { data, error } = await sb.from("unit_owners").insert(row).select("id").single();
  if (error) fail(back, error.message);
  await audit(actor, "unit_owner.add", "unit_owners", data.id, row);
  revalidatePath(back); revalidatePath("/owners"); revalidatePath(`/units/${unitId}`);
  redirect(back);
}

export async function endUnitOwner(f: FormData) {
  const { sb, actor } = await staffCtx();
  const id = s(f, "id")!; const ownerId = s(f, "owner_id")!; const back = `/owners/${ownerId}`;
  const { data, error } = await sb.from("unit_owners").update({ end_date: today() }).eq("id", id).select("unit_id").single();
  if (error) fail(back, error.message);
  await audit(actor, "unit_owner.end", "unit_owners", id, null);
  revalidatePath(back); revalidatePath("/owners"); revalidatePath(`/units/${data.unit_id}`);
  redirect(back);
}

// ---------------------------------------------------------------- knowledge base
export async function saveKbEntry(f: FormData) {
  const { sb, actor } = await staffCtx();
  const key = s(f, "key")!; const back = `/settings/knowledge-base/${encodeURIComponent(key)}`;
  const body = String(f.get("body") ?? "");
  const r = await saveKb({ sb, key, body, note: s(f, "note"), by: actor, push: true });
  if (!r.ok) fail(back, r.error);
  await audit(actor, "kb.save", "kb_entries", r.id, { key, version: r.version, push: r.push });
  revalidatePath("/settings/knowledge-base"); revalidatePath(back);
  const msg = r.push === "ok" ? `Saved as version ${r.version} and pushed to Make.` : r.push === "skipped" ? `Saved as version ${r.version}. (No Make webhook set, nothing pushed.)` : `Saved as version ${r.version}, but the push to Make failed: ${r.push}`;
  redirect(`${back}?message=${encodeURIComponent(msg)}`);
}

export async function restoreKbVersion(f: FormData) {
  const { sb, actor } = await staffCtx();
  const key = s(f, "key")!; const vid = s(f, "version_id")!; const back = `/settings/knowledge-base/${encodeURIComponent(key)}`;
  const { data: v, error: e0 } = await sb.from("kb_versions").select("version, body").eq("id", vid).single();
  if (e0 || !v) fail(back, e0?.message ?? "Version not found");
  const r = await saveKb({ sb, key, body: v.body, note: `Restored version ${v.version}`, by: actor, push: true });
  if (!r.ok) fail(back, r.error);
  await audit(actor, "kb.restore", "kb_entries", r.id, { key, restored: v.version, version: r.version, push: r.push });
  revalidatePath("/settings/knowledge-base"); revalidatePath(back);
  redirect(`${back}?message=${encodeURIComponent(`Restored version ${v.version} as version ${r.version}.`)}`);
}

// ---------------------------------------------------------------- lease term / assistance
export async function saveLeaseTerm(f: FormData) {
  const { sb, actor } = await staffCtx();
  const id = s(f, "lease_id")!; const back = `/leases/${id}`;
  const tm = n(f, "term_months");
  const patch: Record<string, unknown> = {
    term_months: tm != null && Number.isFinite(tm) && tm > 0 ? Math.round(tm) : null,
    end_date: s(f, "end_date"), assistance: !!f.get("assistance"), assistance_agency: s(f, "assistance_agency"),
  };
  if (f.get("renewed")) {
    const { data: cur } = await sb.from("leases").select("renewal_flag").eq("id", id).single();
    if (cur?.renewal_flag === "renew_needed") patch.renewal_flag = "renewed";
  }
  const { error } = await sb.from("leases").update(patch).eq("id", id);
  if (error) fail(back, error.message);
  await audit(actor, "lease.term", "leases", id, patch);
  revalidatePath(back); revalidatePath("/leases"); revalidatePath("/");
  redirect(back);
}

/** Settings → "Sync from Make now". */
export async function runMakeSyncNow() {
  const { actor } = await ctx();
  const { syncMake } = await import("@/lib/make-sync");
  const r = await syncMake();
  await audit(actor, "make.sync.manual", undefined, null, r);
  revalidatePath("/leasing/prospects"); revalidatePath("/leasing/applicants"); revalidatePath("/settings");
  const err = (r.applicants as { error?: string } | undefined)?.error ?? (r.kb as { error?: string } | undefined)?.error ?? (r.skipped as string | undefined);
  redirect(`/settings?${err ? `error=${encodeURIComponent(err)}` : `message=${encodeURIComponent("Synced from Make: " + JSON.stringify(r))}`}`);
}
