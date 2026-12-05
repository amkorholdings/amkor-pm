import "server-only";
import type Stripe from "stripe";
import { stripe } from "./stripe";
import { supabaseAdmin } from "./supabase/admin";
import { quote } from "./fees";
import { audit } from "./audit";

type Db = ReturnType<typeof supabaseAdmin>;
export type MethodType = "card" | "us_bank_account";

export type SavedMethod = {
  id: string; tenant_id: string; stripe_customer_id: string; stripe_payment_method_id: string; type: MethodType;
  brand: string | null; last4: string | null; bank_name: string | null; exp_month: number | null; exp_year: number | null;
  is_default: boolean; status: "active" | "removed" | "failed";
};

/** "Visa ••4242" / "Chase ••6789" */
export function methodLabel(m: Pick<SavedMethod, "type" | "brand" | "bank_name" | "last4">) {
  const name = m.type === "card" ? (m.brand ? m.brand.charAt(0).toUpperCase() + m.brand.slice(1) : "Card") : (m.bank_name ?? "Bank account");
  return `${name} ••${m.last4 ?? "????"}`;
}

/** First date with day-of-month `runDay` that is strictly after `after` (YYYY-MM-DD). run_day is 1..28 so every month has it. */
export function nextRunOn(after: string, runDay: number): string {
  const [y, m, d] = after.split("-").map(Number);
  let yy = y, mm = m;
  if (d >= runDay) { mm += 1; if (mm > 12) { mm = 1; yy += 1; } }
  return `${yy}-${String(mm).padStart(2, "0")}-${String(runDay).padStart(2, "0")}`;
}

export async function ensureCustomer(tenantId: string): Promise<string> {
  const db = supabaseAdmin();
  const { data: t, error } = await db.from("tenants").select("first_name, last_name, email, phone, stripe_customer_id").eq("id", tenantId).single();
  if (error || !t) throw new Error("Tenant not found");
  if (t.stripe_customer_id) return t.stripe_customer_id;
  const c = await stripe().customers.create({
    name: `${t.first_name} ${t.last_name}`.trim(),
    email: t.email ?? undefined, phone: t.phone ?? undefined,
    metadata: { tenant_id: tenantId, source: "amkor-pm" },
  }, { idempotencyKey: `amkor-customer-${tenantId}` });
  // Another request may have raced us; only set it if still empty, then re-read the winner.
  await db.from("tenants").update({ stripe_customer_id: c.id }).eq("id", tenantId).is("stripe_customer_id", null);
  const { data: again } = await db.from("tenants").select("stripe_customer_id").eq("id", tenantId).single();
  return again?.stripe_customer_id ?? c.id;
}

/** Starts a Stripe Checkout session in setup mode. Returns the hosted URL. */
export async function startSetup(tenantId: string, type: MethodType, origin: string): Promise<string> {
  const customer = await ensureCustomer(tenantId);
  const session = await stripe().checkout.sessions.create({
    mode: "setup",
    customer,
    currency: "usd",
    allowed_payment_method_types: [type],
    ...(type === "us_bank_account"
      ? { payment_method_options: { us_bank_account: { verification_method: "instant" as const, financial_connections: { permissions: ["payment_method" as const] } } } }
      : {}),
    metadata: { tenant_id: tenantId, source: "amkor-pm autopay setup" },
    success_url: `${origin}/portal/autopay?setup=done&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/portal/autopay?cancelled=1`,
  });
  if (!session.url) throw new Error("Stripe did not return a setup page");
  return session.url;
}

/**
 * Turns a completed setup session into a saved payment method. Idempotent.
 * `expectTenantId` (portal redirect) makes sure a tenant can only claim their own session.
 */
export async function finishSetup(sessionId: string, expectTenantId?: string): Promise<SavedMethod | null> {
  const db = supabaseAdmin();
  const s = await stripe().checkout.sessions.retrieve(sessionId, { expand: ["setup_intent.payment_method"] });
  if (s.mode !== "setup") return null;
  const customerId = typeof s.customer === "string" ? s.customer : s.customer?.id;
  if (!customerId) return null;
  const { data: tenant } = await db.from("tenants").select("id").eq("stripe_customer_id", customerId).maybeSingle();
  if (!tenant) return null;
  if (expectTenantId && tenant.id !== expectTenantId) throw new Error("That setup session belongs to someone else");
  const si = s.setup_intent;
  if (!si || typeof si === "string" || si.status !== "succeeded") return null;
  const pm = si.payment_method;
  if (!pm || typeof pm === "string") return null;
  if (pm.type !== "card" && pm.type !== "us_bank_account") return null;

  const { count } = await db.from("payment_methods").select("id", { count: "exact", head: true }).eq("tenant_id", tenant.id).eq("status", "active");
  const row = {
    tenant_id: tenant.id, stripe_customer_id: customerId, stripe_payment_method_id: pm.id, type: pm.type as MethodType,
    brand: pm.card?.brand ?? null, last4: pm.card?.last4 ?? pm.us_bank_account?.last4 ?? null,
    bank_name: pm.us_bank_account?.bank_name ?? null,
    exp_month: pm.card?.exp_month ?? null, exp_year: pm.card?.exp_year ?? null,
    status: "active" as const,
  };
  const { data: existing } = await db.from("payment_methods").select("id").eq("stripe_payment_method_id", pm.id).maybeSingle();
  let saved;
  if (existing) {
    ({ data: saved } = await db.from("payment_methods").update(row).eq("id", existing.id).select("*").single());
  } else {
    ({ data: saved } = await db.from("payment_methods").insert({ ...row, is_default: (count ?? 0) === 0 }).select("*").single());
    await audit("stripe", "payment_method.add", "payment_methods", saved?.id ?? null, { tenant: tenant.id, type: pm.type });
  }
  return (saved as SavedMethod) ?? null;
}

/** Detaches a saved method. Refuses while an active autopay enrollment uses it. */
export async function removeMethod(id: string, tenantId?: string): Promise<{ ok: boolean; error?: string }> {
  const db = supabaseAdmin();
  let q = db.from("payment_methods").select("*").eq("id", id);
  if (tenantId) q = q.eq("tenant_id", tenantId);
  const { data: m } = await q.maybeSingle();
  if (!m) return { ok: false, error: "Payment method not found." };
  const { count } = await db.from("autopay_enrollments").select("id", { count: "exact", head: true }).eq("payment_method_id", id).eq("active", true);
  if ((count ?? 0) > 0) return { ok: false, error: "Turn off autopay for that method before removing it." };
  try { await stripe().paymentMethods.detach(m.stripe_payment_method_id); }
  catch (e) { if (!/No such PaymentMethod|not attached/i.test((e as Error).message)) return { ok: false, error: "Stripe could not remove it. Try again." }; }
  await db.from("payment_methods").update({ status: "removed", is_default: false }).eq("id", id);
  await audit(tenantId ? `tenant:${tenantId}` : "staff", "payment_method.remove", "payment_methods", id);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Settling runs (shared by the cron and the Stripe webhook)
// ---------------------------------------------------------------------------
type RunRow = { id: string; enrollment_id: string; lease_id: string; run_date: string; base_cents: number; fee_cents: number; status: string; payment_id: string | null; stripe_payment_intent_id: string | null };

/** Records the ledger payment for a run once money is confirmed. Safe to call twice. */
export async function settleAutopayRun(db: Db, runId: string, paymentIntentId: string, method?: "card" | "ach"): Promise<string | null> {
  const { data: run } = await db.from("autopay_runs").select("*").eq("id", runId).single<RunRow>();
  if (!run) return null;
  if (run.payment_id) {
    if (run.status !== "succeeded") await db.from("autopay_runs").update({ status: "succeeded", error: null }).eq("id", run.id);
    return run.payment_id;
  }
  const { data: enr } = await db.from("autopay_enrollments").select("tenant_id, payment_methods(type)").eq("id", run.enrollment_id).single<{ tenant_id: string; payment_methods: { type: MethodType } | null }>();
  const m = method ?? (enr?.payment_methods?.type === "card" ? "card" : "ach");
  const ins = await db.from("payments").insert({
    lease_id: run.lease_id, tenant_id: enr?.tenant_id ?? null, amount: run.base_cents / 100, payment_date: run.run_date, method: m,
    reference: paymentIntentId, stripe_payment_intent_id: paymentIntentId, processor_fee: run.fee_cents / 100, notes: "Autopay", source: "autopay",
  }).select("id").single();
  let paymentId = ins.data?.id ?? null;
  if (ins.error) {
    if (!/duplicate|unique/i.test(ins.error.message)) throw new Error(ins.error.message);
    const { data: ex } = await db.from("payments").select("id").eq("stripe_payment_intent_id", paymentIntentId).maybeSingle();
    paymentId = ex?.id ?? null;
  } else {
    await audit("stripe", "payment.create", "payments", paymentId, { autopayRun: run.id, amount: run.base_cents / 100, fee: run.fee_cents / 100, method: m });
  }
  await db.from("autopay_runs").update({ status: "succeeded", payment_id: paymentId, stripe_payment_intent_id: paymentIntentId, error: null }).eq("id", run.id);
  return paymentId;
}

/** Marks a run failed, returns the payment if one was posted, flags staff, pauses after two failures in a row. */
export async function failAutopayRun(db: Db, runId: string, error: string): Promise<void> {
  const { data: run } = await db.from("autopay_runs").select("*").eq("id", runId).single<RunRow>();
  if (!run) return;
  await db.from("autopay_runs").update({ status: "failed", error: error.slice(0, 500) }).eq("id", run.id);
  if (run.payment_id) {
    await db.from("payments").update({ returned_at: new Date().toISOString(), notes: `Autopay payment failed: ${error.slice(0, 200)}` }).eq("id", run.payment_id).is("returned_at", null);
  }
  const { data: enr } = await db.from("autopay_enrollments").select("id, tenant_id, lease_id, tenants(first_name, last_name)").eq("id", run.enrollment_id).single<{ id: string; tenant_id: string; lease_id: string; tenants: { first_name: string; last_name: string } | null }>();
  if (!enr) return;
  const { data: last } = await db.from("autopay_runs").select("status").eq("enrollment_id", enr.id).in("status", ["failed", "succeeded", "processing"]).order("run_date", { ascending: false }).limit(2);
  const paused = (last ?? []).length >= 2 && (last ?? []).every((r) => r.status === "failed");
  if (paused) {
    await db.from("autopay_enrollments").update({ active: false, paused_reason: `Paused after 2 failed attempts: ${error.slice(0, 200)}`, updated_at: new Date().toISOString() }).eq("id", enr.id);
  }
  const name = enr.tenants ? `${enr.tenants.first_name} ${enr.tenants.last_name}`.trim() : "tenant";
  await db.from("attention_items").insert({
    agent: "Autopay", headline: `Autopay failed: ${name}`, detail: `${error}${paused ? " — autopay was turned off after 2 failures in a row." : ""}`,
    person_name: name, tenant_id: enr.tenant_id, priority: "high", link: `/tenants/${enr.tenant_id}`,
  });
  await audit("stripe", "autopay.failed", "autopay_runs", run.id, { error, paused });
}

// ---------------------------------------------------------------------------
// Daily run
// ---------------------------------------------------------------------------
export type AutopayResult = { considered: number; charged: number; processing: number; skipped: number; failed: number };

type EnrollRow = {
  id: string; lease_id: string; tenant_id: string; payment_method_id: string; mode: "balance" | "fixed"; fixed_amount: number | null;
  run_day: number; max_amount: number; next_run_on: string | null; last_run_on: string | null;
  payment_methods: SavedMethod | null;
  leases: { status: string; units: { unit_number: string; properties: { name: string } } } | null;
};

export async function runAutopay(asOf: string): Promise<AutopayResult> {
  const db = supabaseAdmin();
  const res: AutopayResult = { considered: 0, charged: 0, processing: 0, skipped: 0, failed: 0 };
  const { data: rows, error } = await db.from("autopay_enrollments")
    .select("*, payment_methods(*), leases(status, units(unit_number, properties(name)))")
    .eq("active", true).returns<EnrollRow[]>();
  if (error) throw new Error(error.message);
  const dom = Number(asOf.slice(8, 10));
  const due = (rows ?? []).filter((e) => (e.next_run_on ? e.next_run_on <= asOf : e.run_day === dom));

  for (const e of due) {
    res.considered++;
    const next = nextRunOn(asOf, e.run_day);
    const advance = () => db.from("autopay_enrollments").update({ last_run_on: asOf, next_run_on: next, updated_at: new Date().toISOString() }).eq("id", e.id);

    // Idempotency: the (enrollment_id, run_date) unique constraint means a second pass the same day cannot create a second run.
    const { data: run, error: runErr } = await db.from("autopay_runs").insert({ enrollment_id: e.id, lease_id: e.lease_id, run_date: asOf, status: "created" }).select("id").single();
    if (runErr) {
      if (/duplicate|unique/i.test(runErr.message)) { await advance(); continue; }
      throw new Error(runErr.message);
    }

    const skip = async (why: string, attention = false) => {
      await db.from("autopay_runs").update({ status: "skipped", error: why }).eq("id", run.id);
      if (attention) {
        await db.from("attention_items").insert({ agent: "Autopay", headline: "Autopay skipped", detail: why, tenant_id: e.tenant_id, priority: "normal", link: `/tenants/${e.tenant_id}` });
      }
      await advance();
      res.skipped++;
    };

    if (!e.leases || e.leases.status === "ended") { await skip("Lease has ended"); continue; }

    let amountDollars: number;
    if (e.mode === "fixed") amountDollars = Number(e.fixed_amount ?? 0);
    else {
      const { data: bal } = await db.from("lease_balances").select("balance").eq("lease_id", e.lease_id).single();
      amountDollars = Number(bal?.balance ?? 0);
    }
    const baseCents = Math.round(amountDollars * 100);
    if (baseCents < 100) { await skip("Nothing to charge (amount under $1.00)"); continue; }
    if (baseCents > Math.round(Number(e.max_amount) * 100)) { await skip(`Amount $${(baseCents / 100).toFixed(2)} is over the autopay maximum of $${Number(e.max_amount).toFixed(2)}`, true); continue; }

    const pm = e.payment_methods;
    if (!pm || pm.status !== "active") {
      await db.from("autopay_runs").update({ base_cents: baseCents }).eq("id", run.id);
      await failAutopayRun(db, run.id, "Saved payment method is no longer available");
      await advance(); res.failed++; continue;
    }

    const payMethod = pm.type === "card" ? "card" : "ach";
    const q = quote(baseCents, payMethod);
    await db.from("autopay_runs").update({ base_cents: q.baseCents, fee_cents: q.feeCents }).eq("id", run.id);
    const label = `${e.leases.units.properties.name} #${e.leases.units.unit_number}`;
    try {
      const pi = await stripe().paymentIntents.create({
        amount: q.totalCents, currency: "usd", customer: pm.stripe_customer_id, payment_method: pm.stripe_payment_method_id,
        off_session: true, confirm: true, allowed_payment_method_types: [pm.type],
        metadata: { autopay_run_id: run.id, lease_id: e.lease_id, tenant_id: e.tenant_id, base_cents: String(q.baseCents), fee_cents: String(q.feeCents), source: "amkor-pm autopay" },
        description: `Autopay — ${label}`,
      }, { idempotencyKey: `autopay-run-${run.id}` });
      await db.from("autopay_runs").update({ stripe_payment_intent_id: pi.id }).eq("id", run.id);
      if (pi.status === "succeeded") {
        await settleAutopayRun(db, run.id, pi.id, payMethod);
        res.charged++;
      } else if (pi.status === "processing") {
        await db.from("autopay_runs").update({ status: "processing" }).eq("id", run.id);
        res.processing++;
      } else {
        try { await stripe().paymentIntents.cancel(pi.id); } catch { /* best effort */ }
        await failAutopayRun(db, run.id, `Payment needs action (${pi.status})`);
        res.failed++;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Stripe error";
      const piId = (err as Stripe.errors.StripeError | undefined)?.payment_intent?.id;
      if (piId) await db.from("autopay_runs").update({ stripe_payment_intent_id: piId }).eq("id", run.id);
      await failAutopayRun(db, run.id, msg);
      res.failed++;
    }
    await advance();
  }
  return res;
}
