import "server-only";
import Stripe from "stripe";
import { getSecrets } from "./secrets";

/** Stripe client with the secret key from the Settings page (or STRIPE_SECRET_KEY). */
let cached: { key: string; client: Stripe } | null = null;
export async function stripe(): Promise<Stripe> {
  const { stripe_secret_key: key } = await getSecrets();
  if (!key) throw new Error("Stripe is not connected. Add the Stripe keys on the Settings page.");
  if (cached?.key !== key) cached = { key, client: new Stripe(key) };
  return cached.client;
}

/** Ready to take payments: secret key, publishable key (for the payment form), and webhook secret. */
export async function stripeConfigured() {
  const s = await getSecrets();
  return !!s.stripe_secret_key && !!s.stripe_publishable_key && !!s.stripe_webhook_secret;
}

export type MethodPreview = {
  type: string;
  card?: { brand?: string | null; funding?: string | null; last4?: string | null } | null;
  us_bank_account?: { bank_name?: string | null; last4?: string | null } | null;
};

export function describeMethod(m: MethodPreview): string {
  if (m.type === "card" && m.card) {
    const brand = m.card.brand ? m.card.brand[0].toUpperCase() + m.card.brand.slice(1) : "Card";
    const kind = m.card.funding === "credit" ? "credit card" : m.card.funding === "debit" ? "debit card" : "card";
    return `${brand} ${kind} ending ${m.card.last4 ?? "????"}`;
  }
  if (m.type === "us_bank_account" && m.us_bank_account) {
    return `${m.us_bank_account.bank_name ?? "Bank account"} ending ${m.us_bank_account.last4 ?? "????"}`;
  }
  return m.type;
}

/** True only when Stripe says for sure that no money moved, so the payment can be marked failed. */
export function definitelyNotCharged(e: unknown): boolean {
  if (!(e instanceof Stripe.errors.StripeError)) return false;
  const pi = (e.raw as { payment_intent?: { status?: string } } | undefined)?.payment_intent;
  if (pi?.status) return ["requires_payment_method", "canceled"].includes(pi.status);
  return e.type === "StripeCardError" || e.type === "StripeInvalidRequestError";
}
