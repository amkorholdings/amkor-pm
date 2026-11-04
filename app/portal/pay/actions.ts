"use server";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { requireTenant } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { stripe } from "@/lib/stripe";
import { quote, toCents, type PayMethod } from "@/lib/fees";
import { audit } from "@/lib/audit";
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
