import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { increaseConfig, increaseList, increaseRequest, type IncreaseConfig, type IncreaseEvent } from "./increase";
import { reconcileLease } from "./trust";
import { paymentAlert } from "./payment-alerts";
import { audit } from "./audit";
import { today, money } from "./format";

/**
 * Money sent to a unit's Increase account number (Western Union direct to bank, online banking, wire) becomes a
 * payment on the unit's live lease by itself. The account number tells us the unit, so no memo is needed.
 * Safe to run any number of times for the same transfer, and for two events of it at once.
 */
export const INCREASE_EVENT_CATEGORIES = [
  "inbound_ach_transfer.created", "inbound_ach_transfer.updated",
  "inbound_real_time_payments_transfer.created", "inbound_real_time_payments_transfer.updated",
  "inbound_wire_transfer.created", "inbound_wire_transfer.updated",
];

const SOURCES: Record<string, { path: string; method: "bank_transfer" | "wire"; label: string }> = {
  inbound_ach_transfer: { path: "/inbound_ach_transfers", method: "bank_transfer", label: "Bank transfer" },
  inbound_real_time_payments_transfer: { path: "/inbound_real_time_payments_transfers", method: "bank_transfer", label: "Instant bank transfer" },
  inbound_wire_transfer: { path: "/inbound_wire_transfers", method: "wire", label: "Wire" },
};

export type Inbound = {
  id: string; type: string; account_id: string | null; account_number_id: string | null;
  amount: number; credit: boolean; state: "pending" | "settled" | "failed"; sender: string; description: string;
};
type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

export function normalize(type: string, o: Obj): Inbound {
  const status = String(o.status);
  let state: Inbound["state"] = "pending";
  let credit = true;
  let sender = "";
  let memo: string | null = null;
  if (type === "inbound_ach_transfer") {
    credit = o.direction === "credit";
    state = status === "accepted" ? "settled" : status === "declined" || status === "returned" ? "failed" : "pending";
    sender = str(o.originator_company_name) ?? "";
    const addenda = (o.addenda as { freeform?: { entries?: { payment_related_information?: string }[] } } | null)?.freeform?.entries?.[0]?.payment_related_information;
    memo = [str(o.originator_company_entry_description), str(addenda)].filter(Boolean).join(" · ");
  } else if (type === "inbound_real_time_payments_transfer") {
    state = status === "confirmed" ? "settled" : status === "declined" || status === "timed_out" ? "failed" : "pending";
    sender = str(o.debtor_name) ?? "";
    memo = str(o.unstructured_remittance_information);
  } else if (type === "inbound_wire_transfer") {
    state = status === "accepted" ? "settled" : status === "declined" || status === "reversed" ? "failed" : "pending";
    sender = str(o.debtor_name) ?? "";
    memo = str(o.unstructured_remittance_information) ?? str(o.description);
  }
  return {
    id: String(o.id), type, account_id: str(o.account_id), account_number_id: str(o.account_number_id),
    amount: Number(o.amount) / 100, credit, state, sender,
    description: [sender, memo].filter(Boolean).join(" · ").slice(0, 300),
  };
}

// Stripe payouts and other business transfers land in Operating too; they aren't tenant payments.
const NOT_TENANT = /stripe|increase|payout/i;

type Db = ReturnType<typeof supabaseAdmin>;

async function upsertRow(db: Db, t: Inbound, status: string, extra: { payment_id?: string | null; error?: string | null } = {}) {
  await db.from("increase_inbound").upsert({
    increase_object_id: t.id, object_type: t.type, account_id: t.account_id, account_number_id: t.account_number_id,
    amount: t.credit ? t.amount : -t.amount, description: t.description, status,
    payment_id: extra.payment_id ?? null, error: extra.error ?? null, updated_at: new Date().toISOString(),
  }, { onConflict: "increase_object_id" });
}

export async function processInbound(t: Inbound, cfg: IncreaseConfig): Promise<string> {
  const db = supabaseAdmin();
  const { data: existing } = await db.from("payments").select("id, lease_id, tenant_id, returned_at, voided_at").eq("increase_transfer_id", t.id).maybeSingle();

  if (existing) {
    if (t.state === "failed" && !existing.returned_at && !existing.voided_at) {
      await db.from("payments").update({ returned_at: new Date().toISOString(), notes: "Returned by the bank" }).eq("id", existing.id);
      await audit("increase", "payment.returned", "payments", existing.id, { transfer: t.id });
      await reconcileLease(existing.lease_id, cfg).catch(() => undefined);
      await paymentAlert({ key: `returned-${t.id}`, priority: "high", tenantId: existing.tenant_id, link: `/leases/${existing.lease_id}`, headline: `A bank transfer of ${money(t.amount)} was returned` });
    }
    await upsertRow(db, t, t.state === "failed" ? "returned" : "posted", { payment_id: existing.id });
    return t.state === "failed" ? "returned" : "posted";
  }
  if (t.state === "failed") { await upsertRow(db, t, "returned"); return "returned"; }
  if (!t.credit) {
    // Money pulled out with an ACH debit. Fine on the Stripe payouts number (Stripe can debit it); anywhere else,
    // especially a unit's number or the trust account, someone may be using the numbers to take money.
    const { data: unitNum } = t.account_number_id
      ? await db.from("unit_bank_numbers").select("unit_id").eq("increase_account_number_id", t.account_number_id).maybeSingle()
      : { data: null };
    const suspicious = !!unitNum || (!!t.account_id && t.account_id === cfg.trust) || !NOT_TENANT.test(t.sender);
    const { data: seenBefore } = await db.from("increase_inbound").select("id").eq("increase_object_id", t.id).maybeSingle();
    await upsertRow(db, t, suspicious ? "error" : "payout", { error: suspicious ? "Money was pulled out of this account by an ACH debit" : "Money out; not a tenant payment" });
    if (suspicious && !seenBefore) { // alert once, even though the daily catch-up sees it again
      await paymentAlert({
        key: `debit-${t.id}`, priority: "high", link: "/bank-accounts",
        headline: `${money(t.amount)} was pulled out of ${unitNum ? "a unit's account number" : t.account_id === cfg.trust ? "the Deposit Trust account" : "an Increase account"} by an ACH debit`,
        detail: `${t.description}. If you didn't authorize it, return it in Increase right away (you have 2 banking days for a business account). Then click "Block debits" on the Bank accounts page.`,
      });
    }
    return suspicious ? "debit" : "payout";
  }

  const { data: num } = t.account_number_id
    ? await db.from("unit_bank_numbers").select("unit_id, kind").eq("increase_account_number_id", t.account_number_id).maybeSingle()
    : { data: null };
  if (!num) {
    const kind = NOT_TENANT.test(t.sender) ? "payout" : "unlinked";
    await upsertRow(db, t, kind, { error: kind === "unlinked" ? "This account number isn't linked to a unit" : null });
    if (kind === "unlinked") await paymentAlert({ key: `unlinked-${t.id}`, headline: `${money(t.amount)} arrived on an Increase number that isn't linked to a unit`, detail: t.description, link: "/bank-accounts" });
    return kind;
  }
  if (t.state === "pending") { await upsertRow(db, t, "pending"); return "pending"; }

  const { data: lease } = await db.from("leases").select("id").eq("unit_id", num.unit_id).in("status", ["active", "eviction"]).maybeSingle();
  if (!lease) {
    await upsertRow(db, t, "unlinked", { error: "The unit has no live lease" });
    await paymentAlert({ key: `nolease-${t.id}`, headline: `${money(t.amount)} arrived for a unit with no live lease`, detail: t.description, link: "/bank-accounts" });
    return "unlinked";
  }
  const { data: primary } = await db.from("lease_tenants").select("tenant_id").eq("lease_id", lease.id).order("is_primary", { ascending: false }).limit(1).maybeSingle();

  const source = SOURCES[t.type];
  const landed = t.account_id && t.account_id === cfg.trust ? "trust" : "operating";
  const { data: payment, error } = await db.from("payments").insert({
    lease_id: lease.id, tenant_id: primary?.tenant_id ?? null, amount: t.amount, payment_date: today(), method: source.method,
    reference: t.description || null, notes: `${source.label} to the ${num.kind === "deposit" ? "security deposit" : "rent"} account${t.sender ? ` from ${t.sender}` : ""}`,
    source: "increase", increase_transfer_id: t.id, landed_account: landed,
  }).select("id").single();
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return processInbound(t, cfg); // another delivery got there first
    throw new Error(error.message);
  }
  await upsertRow(db, t, "posted", { payment_id: payment.id });
  await audit("increase", "payment.create", "payments", payment.id, { transfer: t.id, amount: t.amount, landed });

  // Money sent to the deposit number beyond any deposit owed is rent: it's moved back to Operating.
  if (landed === "trust") {
    const { data: alloc } = await db.from("allocations").select("amount, charges(category)").eq("payment_id", payment.id);
    const toDeposit = (alloc ?? []).filter((a) => (a.charges as unknown as { category: string })?.category === "DEPOSIT").reduce((s, a) => s + Number(a.amount), 0);
    if (toDeposit < t.amount) {
      await paymentAlert({
        key: `excess-${t.id}`, tenantId: primary?.tenant_id, link: `/leases/${lease.id}`,
        headline: `${money(t.amount - toDeposit)} sent to a security deposit number wasn't owed as deposit`,
        detail: "It was applied to rent and is being moved to the Operating account. If this deposit should have been owed, add the deposit charge on the lease.",
      });
    }
  }
  await reconcileLease(lease.id, cfg).catch(() => undefined); // the daily job retries
  return "posted";
}

export async function handleIncreaseEvent(event: IncreaseEvent): Promise<string> {
  const source = SOURCES[event.associated_object_type];
  if (!source) return "ignored";
  const cfg = await increaseConfig();
  if (!cfg) throw new Error("Increase is not connected");
  const o = await increaseRequest<Obj>(cfg, "GET", `${source.path}/${event.associated_object_id}`);
  return processInbound(normalize(event.associated_object_type, o), cfg);
}

/**
 * Catch-up for missed webhooks: every incoming transfer from the last week is processed again, and older ones that
 * couldn't be placed are retried. Already-posted transfers are left as they are.
 */
export async function syncRecentInbound(days = 7) {
  const cfg = await increaseConfig();
  if (!cfg) return { skipped: "Increase not connected" };
  const db = supabaseAdmin();
  const after = new Date(Date.now() - days * 86400000).toISOString();
  const counts: Record<string, number> = {};
  const seen = new Set<string>();
  const run = async (type: string, o: Obj) => {
    seen.add(String(o.id));
    try { const r = await processInbound(normalize(type, o), cfg); counts[r] = (counts[r] ?? 0) + 1; }
    catch { counts.error = (counts.error ?? 0) + 1; }
  };
  for (const [type, s] of Object.entries(SOURCES)) {
    for (const o of await increaseList<Obj>(cfg, s.path, { "created_at.after": after })) await run(type, o);
  }
  const { data: stuck } = await db.from("increase_inbound").select("increase_object_id, object_type").in("status", ["unlinked", "pending", "error"]).gt("amount", 0).limit(300);
  for (const r of stuck ?? []) {
    if (seen.has(r.increase_object_id) || !SOURCES[r.object_type]) continue;
    try { await run(r.object_type, await increaseRequest<Obj>(cfg, "GET", `${SOURCES[r.object_type].path}/${r.increase_object_id}`)); }
    catch { counts.error = (counts.error ?? 0) + 1; }
  }
  return counts;
}
