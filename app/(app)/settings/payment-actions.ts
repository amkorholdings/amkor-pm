"use server";
import { randomBytes } from "crypto";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { clearSecret, getSecrets, saveSecret, SECRETS, type SecretKey } from "@/lib/secrets";
import { stripe } from "@/lib/stripe";
import { STRIPE_EVENTS } from "@/lib/stripe-payouts";
import { increaseConfig, increaseList, increaseRequest, type IncreaseAccount } from "@/lib/increase";
import { INCREASE_EVENT_CATEGORIES } from "@/lib/increase-inbound";
import { MAX_FEE_PERCENT } from "@/lib/fees";

/** Payment and bank keys can only be changed by the manager. */
async function manager() {
  const me = await requireStaff();
  if (me.profile?.role !== "manager") back("Only the manager can change payment settings.", true);
  return { sb: me.sb, userId: me.user.id, actor: me.user.email ?? me.user.id };
}

function back(msg: string, error = false): never {
  redirect(`/settings?${error ? "error" : "message"}=${encodeURIComponent(msg)}#payments`);
}

async function appUrl() {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("host")}`;
}

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

export async function savePaymentKeys(f: FormData) {
  const { userId, actor } = await manager();
  const checks: Partial<Record<SecretKey, RegExp>> = {
    stripe_secret_key: /^(sk|rk)_(live|test)_/, stripe_publishable_key: /^pk_(live|test)_/,
  };
  const saved: string[] = [];
  try {
    for (const k of ["stripe_secret_key", "stripe_publishable_key", "increase_api_key"] as SecretKey[]) {
      const v = s(f, k);
      if (!v) continue; // blank keeps what's saved
      if (checks[k] && !checks[k]!.test(v)) throw new Error(k === "stripe_publishable_key" ? "The publishable key starts with pk_live_ (or pk_test_ for testing)." : "The secret key starts with sk_live_ (or sk_test_ for testing).");
      await saveSecret(k, v, userId);
      saved.push(k);
    }
  } catch (e) { back((e as Error).message, true); }
  await audit(actor, "settings.keys.save", "settings", null, { saved });
  revalidatePath("/settings");
  back(saved.length ? "Saved. Now press Connect." : "Nothing to save.");
}

export async function saveFeeSettings(f: FormData) {
  const { sb, actor } = await manager();
  const num = (k: string, max: number, label: string) => {
    const v = s(f, k);
    const n = Number(v);
    if (!v || !Number.isFinite(n) || n < 0 || n > max) back(`Check the ${label} (0 to ${max}).`, true);
    return n;
  };
  const cap = s(f, "ach_fee_cap");
  const row = {
    card_fee_percent: num("card_fee_percent", MAX_FEE_PERCENT, "credit card surcharge"),
    card_cost_percent: num("card_cost_percent", 10, "card price %"), card_cost_fixed: num("card_cost_fixed", 10, "card price $"),
    ach_fee_percent: num("ach_fee_percent", 10, "bank fee %"), ach_fee_fixed: num("ach_fee_fixed", 50, "bank fee $"),
    ach_fee_cap: cap === "" ? null : num("ach_fee_cap", 100, "bank fee cap"),
    debit_fee_fixed: num("debit_fee_fixed", 50, "debit card fee"),
    no_extra_fee_states: s(f, "no_extra_fee_states").toUpperCase().split(/[\s,]+/).filter((x) => /^[A-Z]{2}$/.test(x)),
    updated_at: new Date().toISOString(),
  };
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) back(error.message, true);
  await audit(actor, "settings.fees.save", "settings", null, row);
  revalidatePath("/settings");
  back("Fees saved.");
}

export async function saveBankAccounts(f: FormData) {
  const { sb, actor } = await manager();
  const row = {
    increase_environment: s(f, "increase_environment") === "sandbox" ? "sandbox" : "production",
    increase_operating_account_id: s(f, "increase_operating_account_id") || null,
    increase_trust_account_id: s(f, "increase_trust_account_id") || null,
    updated_at: new Date().toISOString(),
  };
  if (row.increase_operating_account_id && row.increase_operating_account_id === row.increase_trust_account_id) back("Operating and Deposit Trust must be different accounts.", true);
  const { error } = await sb.from("settings").update(row).eq("id", 1);
  if (error) back(error.message, true);
  await audit(actor, "settings.bank.save", "settings", null, row);
  revalidatePath("/settings");
  back("Bank accounts saved.");
}

export async function clearPaymentKey(f: FormData) {
  const { actor } = await manager();
  const k = s(f, "key") as SecretKey;
  if (!(k in SECRETS)) back("Unknown key", true);
  await clearSecret(k);
  await audit(actor, "settings.keys.clear", "settings", null, { key: k });
  revalidatePath("/settings");
  back("Removed.");
}

/** Checks the Stripe key, then points a Stripe webhook at this app and saves its signing secret. */
export async function connectStripe() {
  const { userId, actor } = await manager();
  const url = `${await appUrl()}/api/stripe/webhook`;
  let msg: string;
  try {
    const st = await stripe();
    const account = await st.accounts.retrieveCurrent();
    // A signing secret is only shown when an endpoint is created: create the new one and save its secret first,
    // then remove older endpoints for the same address, so no event is lost in between.
    const ep = await st.webhookEndpoints.create({ url, enabled_events: STRIPE_EVENTS, description: "amkor-pm: payments, autopay, payouts" });
    await saveSecret("stripe_webhook_secret", ep.secret!, userId);
    for await (const old of st.webhookEndpoints.list({ limit: 100 })) {
      if (old.url === url && old.id !== ep.id) await st.webhookEndpoints.del(old.id);
    }
    msg = `Connected to ${account.settings?.dashboard?.display_name ?? "Stripe"}. Payment updates now go to ${url}.`;
    if (!account.charges_enabled) msg += " Stripe says this account can't take payments yet; finish activation in Stripe.";
    if (!(await getSecrets()).stripe_publishable_key) msg += " Add the publishable key too, or the payment form won't load.";
  } catch (e) { back(`Stripe: ${(e as Error).message}`, true); }
  await audit(actor, "settings.stripe.connect", "settings", null, { url });
  revalidatePath("/settings");
  back(msg);
}

/** Checks the Increase key, picks the Operating and Deposit Trust accounts, and subscribes this app to incoming transfers. */
export async function connectIncrease() {
  const { sb, userId, actor } = await manager();
  const url = `${await appUrl()}/api/increase/webhook`;
  let msg: string;
  try {
    const cfg = await increaseConfig();
    if (!cfg) throw new Error("Add the Increase API key first.");
    const accounts = (await increaseList<IncreaseAccount>(cfg, "/accounts")).filter((a) => a.status === "open");
    const operating = cfg.operating ?? accounts.find((a) => /operating/i.test(a.name))?.id ?? null;
    const trust = cfg.trust ?? accounts.find((a) => /trust|deposit/i.test(a.name) && a.id !== operating)?.id ?? null;
    await sb.from("settings").update({ increase_operating_account_id: operating, increase_trust_account_id: trust }).eq("id", 1);

    const secret = randomBytes(32).toString("hex");
    const created = await increaseRequest<{ id: string }>(cfg, "POST", "/event_subscriptions", {
      url, shared_secret: secret, selected_event_categories: INCREASE_EVENT_CATEGORIES.map((event_category) => ({ event_category })),
    }, `amkor-sub-${secret.slice(0, 16)}`);
    await saveSecret("increase_webhook_secret", secret, userId);
    for (const sub of await increaseList<{ id: string; url: string; status: string }>(cfg, "/event_subscriptions")) {
      if (sub.url === url && sub.status === "active" && sub.id !== created.id) await increaseRequest(cfg, "PATCH", `/event_subscriptions/${sub.id}`, { status: "disabled" });
    }
    msg = `Connected to Increase (${accounts.length} open accounts). Incoming transfers now post to tenant ledgers.`;
    if (!operating || !trust) msg += " Pick the Operating and Deposit Trust accounts below.";
  } catch (e) { back(`Increase: ${(e as Error).message}`, true); }
  await audit(actor, "settings.increase.connect", "settings", null, { url });
  revalidatePath("/settings");
  back(msg);
}
