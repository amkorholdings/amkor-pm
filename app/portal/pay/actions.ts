"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { quote, toCents, type PayMethod } from "@/lib/fees";
import { audit } from "@/lib/audit";
import { parseUploads, INSURANCE_MIMES } from "@/lib/documents";
import { ingest } from "@/lib/comms";
import { money, today, date as fmtDate } from "@/lib/format";
import { processDepositReceipt } from "@/lib/deposit-receipts";
import type { LeaseRef } from "@/lib/types";

export async function startCheckout(formData: FormData) {
  const { sb, user, tenantId } = await requireTenant();
  const leaseId = String(formData.get("lease_id") ?? "");
  const method = String(formData.get("method") ?? "") as PayMethod;
  const baseCents = toCents(String(formData.get("amount") ?? "0"));
  const back = `/portal/pay?lease=${leaseId}`;

  if (!["card", "ach"].includes(method)) redirect(`${back}&error=${encodeURIComponent("Pick bank or card.")}`);
  if (!Number.isInteger(baseCents) || baseCents < 100) redirect(`${back}&error=${encodeURIComponent("Enter an amount of at least $1.00.")}`);
  if (baseCents > 2_000_000) redirect(`${back}&error=${encodeURIComponent("That amount is too large for an online payment. Call the office.")}`);

  // RLS guarantees this lease belongs to the signed-in tenant.
  const { data: lease } = await sb.from("leases").select("id, status, units(unit_number, properties(name))").eq("id", leaseId).returns<LeaseRef[]>().maybeSingle();
  if (!lease || lease.status === "ended") redirect(`/portal?error=${encodeURIComponent("That lease isn't open for payments.")}`);

  const q = quote(baseCents, method);
  const h = await headers();
  const origin = process.env.NEXT_PUBLIC_APP_URL ?? h.get("origin") ?? `https://${h.get("host")}`;
  const label = `${lease.units.properties.name} #${lease.units.unit_number}`;

  const admin = supabaseAdmin();
  const { data: co, error } = await admin.from("portal_checkouts").insert({
    lease_id: leaseId, tenant_id: tenantId, user_id: user.id, method, base_cents: q.baseCents, fee_cents: q.feeCents, status: "started",
  }).select("id").single();
  if (error) redirect(`${back}&error=${encodeURIComponent(error.message)}`);

  let url: string | null = null;
  try {
    const session = await stripe().checkout.sessions.create({
      mode: "payment",
      allowed_payment_method_types: method === "card" ? ["card"] : ["us_bank_account"],
      customer_email: user.email ?? undefined,
      line_items: [
        { quantity: 1, price_data: { currency: "usd", unit_amount: q.baseCents, product_data: { name: `Rent / account payment — ${label}` } } },
        { quantity: 1, price_data: { currency: "usd", unit_amount: q.feeCents, product_data: { name: method === "card" ? "Card convenience fee" : "Bank (ACH) convenience fee" } } },
      ],
      metadata: { checkout_id: co.id, lease_id: leaseId, tenant_id: tenantId, method, base_cents: String(q.baseCents), fee_cents: String(q.feeCents), source: "amkor-pm portal" },
      payment_intent_data: { metadata: { checkout_id: co.id, lease_id: leaseId, source: "amkor-pm portal" } },
      success_url: `${origin}/portal/pay/done?co=${co.id}`,
      cancel_url: `${origin}/portal/pay?lease=${leaseId}&cancelled=1`,
      expires_at: Math.floor(Date.now() / 1000) + 60 * 60,
    });
    await admin.from("portal_checkouts").update({ stripe_session_id: session.id, updated_at: new Date().toISOString() }).eq("id", co.id);
    url = session.url;
  } catch (e) {
    await admin.from("portal_checkouts").update({ status: "failed", failure_reason: String((e as Error).message).slice(0, 500) }).eq("id", co.id);
    redirect(`${back}&error=${encodeURIComponent("We couldn't start the payment. Please try again or call the office.")}`);
  }
  await audit(`tenant:${user.email ?? user.id}`, "portal.checkout.start", "portal_checkouts", co.id, { leaseId, method, baseCents, feeCents: q.feeCents });
  if (!url) redirect(`${back}&error=${encodeURIComponent("Stripe did not return a checkout page.")}`);
  redirect(url);
}

const MONEY_RE = /^\d+(\.\d{1,2})?$/;

/** A tenant uploads the receipt for a cash / money order deposit made at a CO-OP shared branch. Staff post the payment once it shows on the statement. */
export async function submitDepositReceipt(formData: FormData) {
  const { sb, user, tenantId } = await requireTenant();
  const leaseId = String(formData.get("lease_id") ?? "");
  const back = `/portal/pay?lease=${leaseId}`;
  const go = (k: "error" | "message", m: string): never => redirect(`${back}&${k}=${encodeURIComponent(m)}`);

  const amountRaw = String(formData.get("amount") ?? "").replace(/[$,\s]/g, "");
  const depositDate = String(formData.get("deposit_date") ?? "");
  if (!MONEY_RE.test(amountRaw) || Number(amountRaw) <= 0 || Number(amountRaw) > 100_000) go("error", "Enter the amount you deposited.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(depositDate) || depositDate > today()) go("error", "Enter the date of your deposit.");
  const amount = Number(amountRaw);

  // RLS guarantees the lease belongs to the signed-in tenant.
  const { data: lease } = await sb.from("leases").select("id, status, unit_id").eq("id", leaseId).maybeSingle();
  if (!lease || lease.status === "ended") go("error", "That lease isn't open.");

  const [file] = parseUploads(formData.get("uploads"), tenantId, 1, "receipts");
  if (!file) go("error", "Attach a photo or PDF of your deposit receipt (up to 10 MB).");
  if (!INSURANCE_MIMES.includes(file!.mime)) go("error", "The receipt must be a PDF, JPG or PNG.");
  if (file!.size > 10 * 1024 * 1024) go("error", "That file is larger than 10 MB.");

  const admin = supabaseAdmin();
  const { data: tenant } = await admin.from("tenants").select("first_name, last_name, phone, email").eq("id", tenantId).single();
  const name = tenant ? `${tenant.first_name} ${tenant.last_name}`.trim() : "Tenant";
  const amt = money(amount);
  const { data: doc, error } = await admin.from("lease_documents").insert({
    lease_id: leaseId, tenant_id: tenantId, kind: "other", title: `Deposit receipt — ${amt} on ${depositDate}`,
    storage_path: file!.path, mime: file!.mime, size_bytes: file!.size, source: "tenant", uploaded_by: user.email ?? user.id,
  }).select("id").single();
  if (error || !doc) go("error", "We couldn't save that. Please try again.");

  const { data: receipt, error: rErr } = await admin.from("deposit_receipts").insert({
    tenant_id: tenantId, lease_id: leaseId, unit_id: lease!.unit_id, document_id: doc!.id, claimed_amount: amount, claimed_date: depositDate,
  }).select("id").single();

  // The receipt is read and, if everything agrees, posted right now. If any of that fails the tenant still gets the thank-you
  // and the receipt goes to the office (the daily run also retries any receipt that was never read).
  let outcome: { status: string; posted: boolean } | null = null;
  if (receipt) {
    try { outcome = await processDepositReceipt(receipt.id); }
    catch {
      try {
        await ingest({
          provider: "portal", channel: "note", direction: "inbound", agent: "Payments", subject: "Deposit receipt uploaded",
          body: `${name} uploaded a deposit receipt (${amt} on ${depositDate}) and it could not be processed automatically.`, person_name: name, tenant_id: tenantId,
          attention: { headline: `Deposit receipt needs a human: ${name}`, detail: "Automatic processing failed.", priority: "high", link: `/payments/receipts/${receipt.id}` },
        });
      } catch { /* the receipt row is saved; the daily run retries it */ }
    }
  } else {
    // No receipt row (should not happen): fall back to the old hand-off so the office still sees it.
    try {
      await ingest({
        provider: "portal", channel: "note", direction: "inbound", agent: "Payments", subject: "Deposit receipt uploaded",
        body: `${name} uploaded a deposit receipt: ${amt} deposited on ${depositDate}.`, person_name: name, phone: tenant?.phone ?? null, email: tenant?.email ?? null, tenant_id: tenantId,
        attention: { headline: `Deposit receipt uploaded: ${name} ${amt}`, detail: rErr?.message ?? "Post the payment once it shows on the bank statement.", priority: "high", link: `/tenants/${tenantId}` },
      });
    } catch { /* the document is saved */ }
  }
  await audit(`tenant:${user.email ?? user.id}`, "portal.receipt.upload", "leases", leaseId, { amount, depositDate, receiptId: receipt?.id ?? null, status: outcome?.status ?? null });

  if (outcome?.posted && receipt) {
    const { data: done } = await admin.from("deposit_receipts").select("extracted_amount, extracted_date, claimed_date").eq("id", receipt.id).single();
    const readAmt = money(done?.extracted_amount ?? amount);
    const readDate = fmtDate(done?.extracted_date ?? done?.claimed_date ?? depositDate);
    go("message", `We read your receipt: ${readAmt} on ${readDate}. It's posted to your account and will be confirmed against the bank.`);
  }
  go("message", "Thanks — a team member will post it shortly.");
}
