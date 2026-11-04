import "server-only";
import type Stripe from "stripe";
import { supabaseAdmin } from "./supabase/admin";
import { stripe, describeMethod, definitelyNotCharged, type MethodPreview } from "./stripe";
import { tenantFeeCents, feeKind, feeLabel, fromCents, DEFAULT_FEES, type FeeSettings } from "./fees";
import { audit } from "./audit";
import { today, money } from "./format";
import { paymentAlert } from "./payment-alerts";

/**
 * Stripe card and bank payments from the resident portal (built-in payment form) and autopay.
 * A portal_checkouts row tracks each attempt; a payments row is only written once Stripe says the money arrived,
 * so the ledger never shows a payment that didn't happen.
 */

type Db = ReturnType<typeof supabaseAdmin>;

export async function feeSettings(db: Db = supabaseAdmin()): Promise<FeeSettings> {
  const { data } = await db.from("settings")
    .select("card_fee_percent, card_cost_percent, card_cost_fixed, ach_fee_percent, ach_fee_fixed, ach_fee_cap, debit_fee_fixed, no_extra_fee_states").eq("id", 1).single();
  const d = DEFAULT_FEES;
  const n = (v: unknown, fb: number) => (v == null ? fb : Number(v));
  return {
    percent: n(data?.card_fee_percent, d.percent),
    cost: { percent: n(data?.card_cost_percent, d.cost.percent), fixed: n(data?.card_cost_fixed, d.cost.fixed) },
    bank: { percent: n(data?.ach_fee_percent, d.bank.percent), fixed: n(data?.ach_fee_fixed, d.bank.fixed), cap: data ? (data.ach_fee_cap == null ? null : Number(data.ach_fee_cap)) : d.bank.cap },
    debitFixed: n(data?.debit_fee_fixed, d.debitFixed),
    noExtraFeeStates: (data?.no_extra_fee_states as string[] | null) ?? d.noExtraFeeStates,
  };
}

/** The state the lease's home is in; bank and debit fees depend on it. */
export async function leaseState(db: Db, leaseId: string): Promise<string | null> {
  const { data } = await db.from("leases").select("units(properties(state))").eq("id", leaseId).single();
  return (data?.units as unknown as { properties: { state: string | null } } | null)?.properties?.state ?? null;
}

/**
 * What's owed now, less payments already on their way, so nobody is asked for the same money twice: bank payments
 * clearing, and attempts whose result isn't known yet ("checking"). For autopay, a card payment the tenant started
 * in the last day (for example waiting on a bank's confirmation screen) counts too.
 */
export async function amountDueCents(db: Db, leaseId: string, o: { forAutopay?: boolean } = {}): Promise<number> {
  const { data: bal } = await db.from("lease_balances").select("balance").eq("lease_id", leaseId).single();
  const { data: onWay } = await db.from("portal_checkouts").select("base_cents, status, created_at").eq("lease_id", leaseId)
    .in("status", o.forAutopay ? ["processing", "checking", "started"] : ["processing", "checking"]);
  const dayAgo = Date.now() - 86400000;
  const owed = Math.round(Number(bal?.balance ?? 0) * 100);
  const pending = (onWay ?? []).filter((c) => c.status !== "started" || new Date(c.created_at).getTime() > dayAgo)
    .reduce((s, c) => s + Number(c.base_cents), 0);
  return Math.max(0, owed - pending);
}

async function ensureCustomer(db: Db, tenantId: string): Promise<string> {
  const { data: t, error } = await db.from("tenants").select("id, first_name, last_name, email, phone, stripe_customer_id").eq("id", tenantId).single();
  if (error) throw new Error(error.message);
  if (t.stripe_customer_id) return t.stripe_customer_id;
  const c = await (await stripe()).customers.create(
    { name: `${t.first_name} ${t.last_name}`.trim(), email: t.email ?? undefined, phone: t.phone ?? undefined, metadata: { tenant_id: t.id } },
    { idempotencyKey: `customer-${t.id}` },
  );
  await db.from("tenants").update({ stripe_customer_id: c.id }).eq("id", t.id);
  return c.id;
}

export type Quote = { label: string; method: "card" | "ach"; baseCents: number; feeCents: number; totalCents: number; feeLabel: string };

async function previewToken(tokenId: string): Promise<MethodPreview> {
  if (!/^ctoken_[A-Za-z0-9]+$/.test(tokenId)) throw new Error("Invalid payment details. Please enter them again.");
  const t = await (await stripe()).confirmationTokens.retrieve(tokenId);
  if (!t.payment_method_preview) throw new Error("Payment details are missing. Please enter them again.");
  if (t.payment_intent || t.setup_intent) throw new Error("These payment details were already used. Please enter them again.");
  return t.payment_method_preview as unknown as MethodPreview;
}

function methodOf(m: MethodPreview): "card" | "ach" {
  if (m.type === "card") return "card";
  if (m.type === "us_bank_account") return "ach";
  throw new Error("Please pay with a card or a US bank account.");
}

/** The fee for the card or bank the tenant entered, worked out from Stripe's own record of it. */
export async function quote(tokenId: string, baseCents: number, leaseId: string): Promise<Quote> {
  const db = supabaseAdmin();
  const m = await previewToken(tokenId);
  const fee = tenantFeeCents(baseCents, m, await feeSettings(db), await leaseState(db, leaseId));
  return {
    label: describeMethod(m), method: methodOf(m), baseCents, feeCents: fee, totalCents: baseCents + fee,
    feeLabel: feeLabel(feeKind(m), fee, baseCents),
  };
}

const description = (label: string, baseCents: number, feeCents: number, autopay = false) =>
  `${autopay ? "Autopay rent payment" : "Rent payment"} ${label} ${money(baseCents / 100)}` +
  (feeCents ? ` + processing fee ${money(feeCents / 100)}` : "");

export type PayResult =
  | { status: "succeeded" | "processing" | "checking"; checkout_id: string }
  | { status: "requires_action"; checkout_id: string; client_secret: string }
  | { status: "failed"; checkout_id?: string; message: string };

export async function payNow(o: {
  leaseId: string; unitLabel: string; tenantId: string; userId: string; email: string | null;
  baseCents: number; tokenId: string; quotedTotalCents: number; origin: string;
}): Promise<PayResult> {
  const db = supabaseAdmin();
  const q = await quote(o.tokenId, o.baseCents, o.leaseId);
  if (q.totalCents !== o.quotedTotalCents) return { status: "failed", message: "The total changed. Please review it and try again." };
  const customer = await ensureCustomer(db, o.tenantId);
  const { data: co, error } = await db.from("portal_checkouts").insert({
    lease_id: o.leaseId, tenant_id: o.tenantId, user_id: o.userId, method: q.method,
    base_cents: q.baseCents, fee_cents: q.feeCents, status: "started", payment_label: q.label,
  }).select("id").single();
  if (error) throw new Error(error.message);

  let pi: Stripe.PaymentIntent;
  try {
    pi = await (await stripe()).paymentIntents.create(
      {
        amount: q.totalCents, currency: "usd", customer, confirm: true, confirmation_token: o.tokenId,
        allowed_payment_method_types: ["card", "us_bank_account"],
        return_url: `${o.origin}/portal/pay/done?co=${co.id}`,
        description: description(o.unitLabel, q.baseCents, q.feeCents),
        receipt_email: o.email ?? undefined,
        metadata: { checkout_id: co.id, lease_id: o.leaseId, tenant_id: o.tenantId, base_cents: String(q.baseCents), fee_cents: String(q.feeCents), source: "amkor-pm portal" },
      },
      { idempotencyKey: `pi-${co.id}` },
    );
  } catch (e) {
    return chargeError(db, co.id, e);
  }
  await audit(`tenant:${o.email ?? o.userId}`, "portal.payment.start", "portal_checkouts", co.id, { leaseId: o.leaseId, method: q.method, baseCents: q.baseCents, feeCents: q.feeCents });
  return settle(db, co.id, pi);
}

/** A charge request that threw. Only a definite decline is marked failed; anything else stays "checking". */
async function chargeError(db: Db, checkoutId: string, e: unknown): Promise<PayResult> {
  const raw = (e as { raw?: { payment_intent?: { id?: string; status?: string } } })?.raw?.payment_intent;
  if (raw?.id) await db.from("portal_checkouts").update({ stripe_payment_intent_id: raw.id, stripe_status: raw.status ?? null }).eq("id", checkoutId);
  if (definitelyNotCharged(e)) {
    const message = (e as Error).message || "The payment was declined.";
    await markFailed(checkoutId, message);
    return { status: "failed", checkout_id: checkoutId, message };
  }
  await db.from("portal_checkouts").update({ status: "checking", updated_at: new Date().toISOString() }).eq("id", checkoutId).eq("status", "started");
  return { status: "checking", checkout_id: checkoutId };
}

/** Acts on a PaymentIntent right after it's created. Webhooks handle everything later, and recording is safe to repeat. */
async function settle(db: Db, checkoutId: string, pi: Stripe.PaymentIntent): Promise<PayResult> {
  try {
    const { error } = await db.from("portal_checkouts")
      .update({ stripe_payment_intent_id: pi.id, stripe_status: pi.status, updated_at: new Date().toISOString() }).eq("id", checkoutId);
    if (error) throw new Error(error.message);
    switch (pi.status) {
      case "succeeded":
        await recordPaid(checkoutId, pi.id);
        return { status: "succeeded", checkout_id: checkoutId };
      case "processing":
        await db.from("portal_checkouts").update({ status: "processing" }).eq("id", checkoutId).in("status", ["started", "checking"]);
        return { status: "processing", checkout_id: checkoutId };
      case "requires_action":
        return { status: "requires_action", checkout_id: checkoutId, client_secret: pi.client_secret! };
      case "requires_payment_method":
      case "canceled": {
        const message = pi.last_payment_error?.message ?? "The payment was declined.";
        await markFailed(checkoutId, message);
        return { status: "failed", checkout_id: checkoutId, message };
      }
      default:
        return { status: "checking", checkout_id: checkoutId };
    }
  } catch {
    return { status: pi.status === "succeeded" ? "succeeded" : "checking", checkout_id: checkoutId };
  }
}

/**
 * Writes the payment to the ledger once Stripe says it succeeded. Safe to call any number of times, and works even
 * if the attempt was wrongly marked failed or checking (Stripe is the source of truth).
 */
export async function recordPaid(checkoutId: string, paymentIntentId: string) {
  const db = supabaseAdmin();
  const { data: co } = await db.from("portal_checkouts").select("*").eq("id", checkoutId).maybeSingle();
  if (!co) return;
  if (co.status === "paid" && co.payment_id) return;
  if (co.status === "refunded" || co.status === "disputed") {
    await paymentAlert({ key: `late-success-${co.id}`, headline: `Stripe reported a refunded or disputed payment as succeeded`, detail: `Checkout ${co.id}, payment ${paymentIntentId}. Check it in Stripe.`, tenantId: co.tenant_id });
    return;
  }
  let paymentId: string | null = null;
  const { data: payment, error } = await db.from("payments").insert({
    lease_id: co.lease_id, tenant_id: co.tenant_id, amount: co.base_cents / 100, payment_date: today(),
    method: co.method === "ach" ? "ach" : "card", reference: paymentIntentId, stripe_payment_intent_id: paymentIntentId,
    processor_fee: co.fee_cents / 100, notes: co.autopay_id ? "Autopay" : "Paid online through the resident portal",
    source: co.autopay_id ? "autopay" : "portal", portal_checkout_id: co.id, landed_account: "operating",
  }).select("id").single();
  if (error) {
    if (!/duplicate|unique/i.test(error.message)) throw new Error(error.message);
    const { data: existing } = await db.from("payments").select("id").eq("stripe_payment_intent_id", paymentIntentId).single();
    paymentId = existing?.id ?? null;
  } else {
    paymentId = payment.id;
  }
  await db.from("portal_checkouts").update({
    status: "paid", stripe_payment_intent_id: paymentIntentId, stripe_status: "succeeded", payment_id: paymentId, failure_reason: null,
    updated_at: new Date().toISOString(),
  }).eq("id", co.id);
  if (co.autopay_id) await db.from("autopay_enrollments").update({ last_error: null }).eq("id", co.autopay_id);
  await audit("stripe", "payment.create", "payments", paymentId, { checkout: co.id, amount: co.base_cents / 100, fee: co.fee_cents / 100, method: co.method });
}

export async function markFailed(checkoutId: string, reason: string) {
  const db = supabaseAdmin();
  const { data: co } = await db.from("portal_checkouts")
    .update({ status: "failed", failure_reason: reason.slice(0, 500), updated_at: new Date().toISOString() })
    .eq("id", checkoutId).in("status", ["started", "processing", "checking"])
    .select("id, lease_id, tenant_id, base_cents, autopay_id").maybeSingle();
  if (!co) return;
  if (co.autopay_id) {
    await db.from("autopay_enrollments").update({ last_error: reason.slice(0, 500) }).eq("id", co.autopay_id);
    await paymentAlert({
      key: `autopay-failed-${co.id}`, priority: "high", tenantId: co.tenant_id, link: `/leases/${co.lease_id}`,
      headline: `Autopay of $${fromCents(co.base_cents)} failed`, detail: reason,
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Autopay

export type AutopayStart =
  | { status: "saved"; label: string }
  | { status: "pending"; message: string }
  | { status: "requires_action"; client_secret: string; setup_intent_id: string }
  | { status: "failed"; message: string };

export async function startAutopay(o: { leaseId: string; tenantId: string; tokenId: string; day: number; origin: string }): Promise<AutopayStart> {
  if (!Number.isInteger(o.day) || o.day < 1 || o.day > 28) return { status: "failed", message: "Pick a day from 1 to 28." };
  const db = supabaseAdmin();
  methodOf(await previewToken(o.tokenId));
  const customer = await ensureCustomer(db, o.tenantId);
  try {
    const si = await (await stripe()).setupIntents.create(
      {
        customer, confirm: true, confirmation_token: o.tokenId, usage: "off_session",
        allowed_payment_method_types: ["card", "us_bank_account"], return_url: `${o.origin}/portal?autopay=1`,
        metadata: { purpose: "autopay", lease_id: o.leaseId, tenant_id: o.tenantId, day_of_month: String(o.day) },
      },
      { idempotencyKey: `si-${o.tokenId}` },
    );
    if (si.status === "succeeded") return { status: "saved", label: await saveEnrollment(si.id) };
    if (si.status === "requires_action") {
      if (si.next_action?.type === "verify_with_microdeposits") {
        return { status: "pending", message: "Stripe will send two small deposits to your bank account. Autopay starts once you confirm them from the email Stripe sends." };
      }
      return { status: "requires_action", client_secret: si.client_secret!, setup_intent_id: si.id };
    }
    return { status: "failed", message: "That card or bank account couldn't be saved." };
  } catch (e) {
    return { status: "failed", message: (e as Error).message || "That card or bank account couldn't be saved." };
  }
}

/**
 * Creates the enrollment from a succeeded SetupIntent, replacing any earlier one on the lease. A SetupIntent only
 * ever creates one enrollment, and one started before the tenant last turned autopay off is ignored, so a late or
 * retried webhook can't turn autopay back on.
 */
export async function saveEnrollment(setupIntentId: string): Promise<string> {
  const db = supabaseAdmin();
  const s = await stripe();
  const si = await s.setupIntents.retrieve(setupIntentId);
  if (si.status !== "succeeded" || si.metadata?.purpose !== "autopay") throw new Error("Autopay setup isn't complete");
  const { lease_id, tenant_id } = si.metadata;
  const { data: t } = await db.from("tenants").select("stripe_customer_id").eq("id", tenant_id).single();
  const customer = typeof si.customer === "string" ? si.customer : si.customer?.id;
  if (!t || t.stripe_customer_id !== customer) throw new Error("Autopay setup doesn't match this tenant");
  const pmId = typeof si.payment_method === "string" ? si.payment_method : si.payment_method!.id;
  const pm = await s.paymentMethods.retrieve(pmId);
  const label = describeMethod(pm as unknown as MethodPreview);

  const { data: already } = await db.from("autopay_enrollments").select("id").eq("setup_intent_id", si.id).maybeSingle();
  if (already) return label;
  const { data: canceledAfter } = await db.from("autopay_enrollments").select("id").eq("lease_id", lease_id)
    .gt("canceled_at", new Date(si.created * 1000).toISOString()).limit(1);
  if (canceledAfter?.length) return label;
  // A slow bank verification finishing after the tenant already set up a newer method doesn't replace it.
  const { data: newer } = await db.from("autopay_enrollments").select("id").eq("lease_id", lease_id).eq("active", true)
    .gt("created_at", new Date(si.created * 1000).toISOString()).limit(1);
  if (newer?.length) return label;

  await db.from("autopay_enrollments").update({ active: false, canceled_at: new Date().toISOString() }).eq("lease_id", lease_id).eq("active", true);
  const { error } = await db.from("autopay_enrollments").insert({
    lease_id, tenant_id, setup_intent_id: si.id, stripe_payment_method_id: pm.id,
    method_type: pm.type === "card" ? "card" : "us_bank_account", card_funding: pm.card?.funding ?? null, label,
    day_of_month: Math.min(28, Math.max(1, Number(si.metadata.day_of_month) || 1)),
  });
  if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
  await audit("stripe", "autopay.enroll", "leases", lease_id, { label, day: si.metadata.day_of_month });
  return label;
}

export async function cancelAutopay(leaseId: string, actor: string) {
  const db = supabaseAdmin();
  await db.from("autopay_enrollments").update({ active: false, canceled_at: new Date().toISOString() }).eq("lease_id", leaseId).eq("active", true);
  await audit(actor, "autopay.cancel", "leases", leaseId, null);
}

/**
 * Charges every autopay due today, after the morning's rent charges are posted. The day's attempt is claimed by
 * inserting its checkout row (unique per enrollment and day), so overlapping runs can't both start one. A run that
 * finds the day's row still "started" (an earlier run was cut off) finishes it with the same amounts and the same
 * Stripe idempotency key, so the tenant is charged at most once.
 */
export async function runAutopay(asOf = today()) {
  const db = supabaseAdmin();
  const day = Number(asOf.slice(8, 10));
  const fees = await feeSettings(db);
  const { data: due } = await db.from("autopay_enrollments")
    .select("id, lease_id, tenant_id, stripe_payment_method_id, method_type, card_funding, label")
    .eq("active", true).eq("day_of_month", day);
  const out = { charged: 0, nothing_due: 0, failed: 0, skipped: 0 };

  for (const e of due ?? []) {
    const { data: lease } = await db.from("leases").select("status, units(unit_number, properties(name))").eq("id", e.lease_id).single();
    if (!lease || !["active", "eviction"].includes(lease.status)) {
      await cancelAutopay(e.lease_id, "system");
      out.skipped++;
      continue;
    }
    let co: { id: string; base_cents: number; fee_cents: number } | null = null;
    const { data: today_ } = await db.from("portal_checkouts").select("id, base_cents, fee_cents, status, stripe_payment_intent_id")
      .eq("autopay_id", e.id).eq("autopay_run_on", asOf).maybeSingle();
    if (today_) {
      if (today_.status !== "started" || today_.stripe_payment_intent_id) { out.skipped++; continue; }
      co = today_;
    } else {
      const base = await amountDueCents(db, e.lease_id, { forAutopay: true });
      if (base < 100) { out.nothing_due++; continue; }
      const fee = tenantFeeCents(base, { type: e.method_type === "card" ? "card" : "us_bank_account", card: { funding: e.card_funding } }, fees, await leaseState(db, e.lease_id));
      const { data: ins, error } = await db.from("portal_checkouts").insert({
        lease_id: e.lease_id, tenant_id: e.tenant_id, method: e.method_type === "card" ? "card" : "ach",
        base_cents: base, fee_cents: fee, status: "started", payment_label: e.label, autopay_id: e.id, autopay_run_on: asOf,
      }).select("id, base_cents, fee_cents").single();
      if (error) {
        if (/duplicate|unique/i.test(error.message)) { out.skipped++; continue; } // another run has it
        await db.from("autopay_enrollments").update({ last_error: error.message }).eq("id", e.id);
        await paymentAlert({ key: `autopay-start-${e.id}-${asOf}`, priority: "high", tenantId: e.tenant_id, headline: "Autopay couldn't start", detail: error.message, link: `/leases/${e.lease_id}` });
        out.failed++;
        continue;
      }
      co = ins;
    }
    await db.from("autopay_enrollments").update({ last_run_on: asOf, last_error: null }).eq("id", e.id);
    const base = Number(co.base_cents);
    const fee = Number(co.fee_cents);
    const unit = lease.units as unknown as { unit_number: string; properties: { name: string } } | null;
    let r: PayResult;
    try {
      const customer = await ensureCustomer(db, e.tenant_id);
      const pi = await (await stripe()).paymentIntents.create(
        {
          amount: base + fee, currency: "usd", customer, payment_method: e.stripe_payment_method_id,
          allowed_payment_method_types: ["card", "us_bank_account"], off_session: true, confirm: true,
          description: description(unit ? `${unit.properties.name} #${unit.unit_number}` : "", base, fee, true),
          metadata: { checkout_id: co.id, lease_id: e.lease_id, tenant_id: e.tenant_id, autopay_id: e.id, base_cents: String(base), fee_cents: String(fee), source: "amkor-pm autopay" },
        },
        { idempotencyKey: `autopay-${co.id}` },
      );
      r = await settle(db, co.id, pi);
      if (r.status === "requires_action") {
        // Off-session charges can't wait for the tenant: cancel and ask them to pay in the portal.
        await (await stripe()).paymentIntents.cancel(pi.id).catch(() => undefined);
        await markFailed(co.id, "The card issuer asked the tenant to confirm this payment. They need to pay in the portal.");
        r = { status: "failed", checkout_id: co.id, message: "needs confirmation" };
      }
    } catch (err) {
      r = await chargeError(db, co.id, err);
    }
    if (r.status === "failed") out.failed++; else out.charged++;
  }
  return out;
}

/**
 * Attempts a tenant started but never finished (a card check or bank verification they walked away from), and
 * attempts left "checking", are settled against Stripe: recorded if they went through, otherwise canceled so
 * they stop counting. Cards after a day, bank accounts after ten.
 */
export async function settleStaleCheckouts() {
  const db = supabaseAdmin();
  const now = Date.now();
  const { data: rows } = await db.from("portal_checkouts")
    .select("id, method, created_at, stripe_payment_intent_id, stripe_session_id, status")
    .in("status", ["started", "checking"]).lt("created_at", new Date(now - 86400000).toISOString());
  let settled = 0;
  const s = await stripe();
  for (const r of rows ?? []) {
    if (!r.stripe_payment_intent_id) {
      if (!r.stripe_session_id) { await markFailed(r.id, "The payment was never started"); settled++; }
      continue; // old hosted checkout pages expire through their own webhook
    }
    try {
      const pi = await s.paymentIntents.retrieve(r.stripe_payment_intent_id);
      await db.from("portal_checkouts").update({ stripe_status: pi.status }).eq("id", r.id);
      const ageDays = (now - new Date(r.created_at).getTime()) / 86400000;
      if (pi.status === "succeeded") { await recordPaid(r.id, pi.id); settled++; }
      else if (pi.status === "processing") { await db.from("portal_checkouts").update({ status: "processing" }).eq("id", r.id); settled++; }
      else if (pi.status === "canceled") { await markFailed(r.id, "Canceled"); settled++; }
      else if (r.method === "card" || ageDays > 10) {
        await s.paymentIntents.cancel(pi.id);
        await markFailed(r.id, "Not finished by the tenant");
        settled++;
      }
    } catch {
      // Tried again tomorrow.
    }
  }
  return { settled };
}
