import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { unverifyReceiptsForRemoved } from "./deposit-receipts";

/**
 * Plaid bank feed. Its only job here is to confirm that cash deposits tenants made at the shared branch really reached the
 * bank. Keys come from PLAID_CLIENT_ID / PLAID_SECRET; the environment is a setting. Nothing is categorized or booked.
 */
export const PLAID_PURPOSES = ["operating", "shared_branch_deposits", "deposit_trust", "other"] as const;
export type PlaidPurpose = (typeof PLAID_PURPOSES)[number];

export const plaidConfigured = () => !!process.env.PLAID_CLIENT_ID && !!process.env.PLAID_SECRET;

const HOSTS: Record<string, string> = { sandbox: "https://sandbox.plaid.com", development: "https://development.plaid.com", production: "https://production.plaid.com" };

export async function plaid<T = Record<string, unknown>>(path: string, body: Record<string, unknown>): Promise<T> {
  const clientId = process.env.PLAID_CLIENT_ID, secret = process.env.PLAID_SECRET;
  if (!clientId || !secret) throw new Error("Plaid is not connected: add PLAID_CLIENT_ID and PLAID_SECRET in Vercel.");
  const { data: st } = await supabaseAdmin().from("settings").select("plaid_environment").eq("id", 1).single();
  const base = HOSTS[st?.plaid_environment ?? "production"] ?? HOSTS.production;
  const res = await fetch(`${base}${path}`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: clientId, secret, ...body }), signal: AbortSignal.timeout(60_000),
  });
  const json = (await res.json().catch(() => ({}))) as { error_code?: string; error_message?: string };
  if (!res.ok) throw new Error(`Plaid ${path}: ${json.error_code ?? ""} ${json.error_message ?? res.statusText}`.replace(/\s+/g, " ").trim());
  return json as T;
}

export async function createLinkToken(userId: string) {
  const site = process.env.NEXT_PUBLIC_APP_URL;
  return plaid<{ link_token: string }>("/link/token/create", {
    user: { client_user_id: userId }, client_name: "Amkor Holdings", products: ["transactions"], country_codes: ["US"], language: "en",
    transactions: { days_requested: 90 },
    ...(site ? { webhook: `${site.replace(/\/$/, "")}/api/plaid/webhook` } : {}),
  });
}

type PlaidAccount = { account_id: string; name: string; mask: string | null; type: string; subtype: string | null };

/** Stores a freshly linked bank login and one bank_accounts row per account, all tagged with the chosen purpose, then syncs. */
export async function exchangeAndStore(o: { publicToken: string; purpose: PlaidPurpose; institutionName?: string | null }) {
  const db = supabaseAdmin();
  const ex = await plaid<{ access_token: string; item_id: string }>("/item/public_token/exchange", { public_token: o.publicToken });
  const { data: item, error } = await db.from("plaid_items")
    .upsert({ plaid_item_id: ex.item_id, access_token: ex.access_token, institution_name: o.institutionName ?? null, status: "active" }, { onConflict: "plaid_item_id" })
    .select("id").single();
  if (error) throw new Error(error.message);
  const { accounts } = await plaid<{ accounts: PlaidAccount[] }>("/accounts/get", { access_token: ex.access_token });
  const created: string[] = [];
  for (const a of accounts) {
    const kind = a.type === "credit" ? "credit_card" : a.subtype === "savings" ? "savings" : "checking";
    const label = `${o.institutionName ?? "Bank"} ${a.name}${a.mask ? ` x${a.mask}` : ""}`;
    const { data: existing } = await db.from("bank_accounts").select("id").eq("plaid_account_id", a.account_id).maybeSingle();
    if (existing) { await db.from("bank_accounts").update({ plaid_item_id: item.id, mask: a.mask }).eq("id", existing.id); continue; }
    const { error: e } = await db.from("bank_accounts").insert({
      plaid_item_id: item.id, plaid_account_id: a.account_id, name: label, mask: a.mask, kind, purpose: o.purpose,
      holds_security_deposits: o.purpose === "deposit_trust",
    });
    if (e) throw new Error(e.message);
    created.push(label);
  }
  const sync = await syncAllItems();
  return { accounts: created, sync };
}

type Tx = { transaction_id: string; account_id: string; date: string; amount: number; name: string; merchant_name?: string | null; pending: boolean; personal_finance_category?: { primary?: string } };

/**
 * Pulls added, changed and removed transactions since each item's cursor (all items, or just one Plaid item id).
 * Plaid reports money OUT as positive; we store money IN as positive. Safe to run any number of times.
 */
export async function syncAllItems(onlyPlaidItemId?: string) {
  const db = supabaseAdmin();
  let q = db.from("plaid_items").select("id, plaid_item_id, access_token, sync_cursor").eq("status", "active");
  if (onlyPlaidItemId) q = q.eq("plaid_item_id", onlyPlaidItemId);
  const { data: items, error } = await q;
  if (error) throw new Error(error.message);
  const { data: accounts } = await db.from("bank_accounts").select("id, plaid_account_id");
  const byPlaid = new Map((accounts ?? []).map((a) => [a.plaid_account_id as string, a.id as string]));

  let added = 0, removed = 0;
  const errors: string[] = [];
  for (const item of items ?? []) {
    try {
      let cursor: string | null = item.sync_cursor;
      for (;;) {
        const page: { added: Tx[]; modified: Tx[]; removed: { transaction_id: string }[]; next_cursor: string; has_more: boolean } = await plaid("/transactions/sync", { access_token: item.access_token, ...(cursor ? { cursor } : {}), count: 500 });
        const rows = [...page.added, ...page.modified].filter((t) => byPlaid.has(t.account_id)).map((t) => ({
          bank_account_id: byPlaid.get(t.account_id), plaid_transaction_id: t.transaction_id, posted_date: t.date,
          amount: -t.amount, description: t.name, merchant_name: t.merchant_name ?? null,
          plaid_category: t.personal_finance_category?.primary ?? null, pending: t.pending,
        }));
        // status is left out on purpose: new rows get the default, rows already handled keep theirs.
        if (rows.length) {
          const { error: e } = await db.from("bank_transactions").upsert(rows, { onConflict: "plaid_transaction_id" });
          if (e) throw new Error(e.message);
          added += rows.length;
        }
        if (page.removed.length) {
          const ids = page.removed.map((r) => r.transaction_id);
          await unverifyReceiptsForRemoved(ids);
          await db.from("bank_transactions").update({ status: "excluded" }).in("plaid_transaction_id", ids).is("journal_entry_id", null);
          removed += ids.length;
        }
        cursor = page.next_cursor;
        if (!page.has_more) break;
      }
      await db.from("plaid_items").update({ sync_cursor: cursor, last_synced_at: new Date().toISOString() }).eq("id", item.id);
    } catch (e) {
      errors.push(`${item.plaid_item_id}: ${e instanceof Error ? e.message : "failed"}`);
    }
  }
  return { items: (items ?? []).length, added, removed, errors };
}
