import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import { supabaseAdmin } from "./supabase/admin";

/**
 * Minimal Increase client over the REST API. The API key is INCREASE_API_KEY and the webhook signing secret
 * INCREASE_WEBHOOK_SECRET (both Vercel environment variables). Neither is ever logged or shown.
 */
export class IncreaseError extends Error {
  constructor(message: string, public status: number, public type?: string) { super(message); }
}

export type IncreaseConfig = { apiKey: string; base: string; operating: string | null; trust: string | null };

export const increaseConfigured = () => !!process.env.INCREASE_API_KEY;

export async function increaseConfig(): Promise<IncreaseConfig | null> {
  const apiKey = process.env.INCREASE_API_KEY;
  if (!apiKey) return null;
  const { data } = await supabaseAdmin().from("settings")
    .select("increase_environment, increase_operating_account_id, increase_trust_account_id").eq("id", 1).single();
  return {
    apiKey,
    base: data?.increase_environment === "sandbox" ? "https://sandbox.increase.com" : "https://api.increase.com",
    operating: data?.increase_operating_account_id || null,
    trust: data?.increase_trust_account_id || null,
  };
}

export async function increaseRequest<T = Record<string, unknown>>(
  cfg: IncreaseConfig, method: "GET" | "POST" | "PATCH", path: string,
  body?: Record<string, unknown> | null, idempotencyKey?: string,
): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.apiKey}` };
  if (body) headers["Content-Type"] = "application/json";
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  const res = await fetch(`${cfg.base}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new IncreaseError(json?.detail ?? json?.title ?? `Increase error ${res.status}`, res.status, json?.type);
  return json as T;
}

/** Follows Increase's cursor pagination to the end. */
export async function increaseList<T>(cfg: IncreaseConfig, path: string, query: Record<string, string> = {}): Promise<T[]> {
  const out: T[] = [];
  let cursor: string | null = null;
  do {
    const p = new URLSearchParams({ ...query, limit: "100" });
    if (cursor) p.set("cursor", cursor);
    const page: { data: T[]; next_cursor: string | null } = await increaseRequest(cfg, "GET", `${path}?${p}`);
    out.push(...page.data);
    cursor = page.next_cursor;
  } while (cursor);
  return out;
}

export type IncreaseAccount = { id: string; name: string; status: string };
export type IncreaseAccountNumber = { id: string; account_id: string; name: string; account_number: string; routing_number: string; status: string };
export type IncreaseEvent = { id: string; category: string; associated_object_type: string; associated_object_id: string; created_at: string };

/** Open accounts, for the Settings page selects. Empty when Increase isn't connected or the call fails. */
export async function listIncreaseAccounts(): Promise<IncreaseAccount[]> {
  const cfg = await increaseConfig();
  if (!cfg) return [];
  try {
    return (await increaseList<IncreaseAccount>(cfg, "/accounts")).filter((a) => a.status === "open");
  } catch {
    return [];
  }
}

/**
 * Verifies an Increase webhook: HMAC-SHA256 with the endpoint's secret over `${webhook-id}.${webhook-timestamp}.${body}`,
 * base64, sent as "v1,<sig>" (several, space separated, while a secret rotates). Older than five minutes is rejected.
 * Throws on any problem; returns the parsed event otherwise.
 */
export function verifyIncreaseWebhook(
  rawBody: string, headers: Headers | { get(name: string): string | null }, now = Date.now(),
): IncreaseEvent {
  const secret = process.env.INCREASE_WEBHOOK_SECRET;
  if (!secret) throw new Error("Missing Increase webhook secret");
  const id = headers.get("webhook-id"), timestamp = headers.get("webhook-timestamp"), signature = headers.get("webhook-signature");
  if (!id || !timestamp || !signature) throw new Error("Missing webhook headers");
  if (!Number.isFinite(Number(timestamp)) || Math.abs(now / 1000 - Number(timestamp)) > 300) throw new Error("Webhook too old");
  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`).digest();
  const ok = signature.split(" ").map((x) => x.split(",")).filter(([v]) => v === "v1").some(([, sig]) => {
    const given = Buffer.from(sig ?? "", "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new Error("Invalid signature");
  return JSON.parse(rawBody) as IncreaseEvent;
}

/**
 * Makes sure the unit has its rent number (Operating account) and deposit number (Deposit Trust account, only when
 * the trust account is set in Settings). Safe to repeat: Increase de-duplicates on the idempotency key and the row is upserted.
 * Returns the kinds created now and the kinds skipped (already there, or no trust account).
 */
export async function ensureUnitBankNumbers(unitId: string): Promise<{ created: string[]; skipped: string[] }> {
  const cfg = await increaseConfig();
  if (!cfg) throw new Error("Increase is not connected (INCREASE_API_KEY is not set).");
  if (!cfg.operating) throw new Error("Choose the Operating account in Settings first.");
  const db = supabaseAdmin();
  const { data: unit } = await db.from("units").select("unit_number, properties(name)").eq("id", unitId).single<{ unit_number: string; properties: { name: string } }>();
  if (!unit) throw new Error("Unit not found.");
  const label = `${unit.properties.name} #${unit.unit_number}`;
  const { data: have } = await db.from("unit_bank_numbers").select("kind").eq("unit_id", unitId);
  const haveKinds = new Set((have ?? []).map((r) => r.kind));

  const created: string[] = [], skipped: string[] = [];
  for (const [kind, accountId] of [["rent", cfg.operating], ["deposit", cfg.trust]] as const) {
    if (haveKinds.has(kind) || !accountId) { skipped.push(kind); continue; }
    const n = await increaseRequest<IncreaseAccountNumber>(cfg, "POST", "/account_numbers", {
      account_id: accountId, name: `${label} ${kind}`,
      inbound_ach: { debit_status: "blocked" }, inbound_checks: { status: "check_transfers_only" },
    }, `unit-${unitId}-${kind}`);
    const { error } = await db.from("unit_bank_numbers").upsert({
      increase_account_number_id: n.id, unit_id: unitId, kind, account_number: n.account_number,
      routing_number: n.routing_number, increase_account_id: n.account_id ?? accountId,
    }, { onConflict: "unit_id,kind" });
    if (error) throw new Error(error.message);
    created.push(kind);
  }
  return { created, skipped };
}
