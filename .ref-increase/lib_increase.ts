import "server-only";
import { createHmac, timingSafeEqual } from "crypto";
import { getSecrets } from "./secrets";
import { supabaseAdmin } from "./supabase/admin";

/** Minimal Increase client over the REST API. The key comes from the Settings page (or INCREASE_API_KEY). */
export class IncreaseError extends Error {
  constructor(message: string, public status: number, public type?: string) { super(message); }
}

export type IncreaseConfig = { apiKey: string; base: string; operating: string | null; trust: string | null };

export async function increaseConfig(): Promise<IncreaseConfig | null> {
  const { increase_api_key } = await getSecrets();
  if (!increase_api_key) return null;
  const { data } = await supabaseAdmin().from("settings")
    .select("increase_environment, increase_operating_account_id, increase_trust_account_id").eq("id", 1).single();
  return {
    apiKey: increase_api_key,
    base: data?.increase_environment === "sandbox" ? "https://sandbox.increase.com" : "https://api.increase.com",
    operating: data?.increase_operating_account_id ?? null,
    trust: data?.increase_trust_account_id ?? null,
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
export type IncreaseAccountNumber = { id: string; account_id: string; name: string; account_number: string; routing_number: string; status: string; inbound_ach?: { debit_status?: string } };
export type IncreaseEvent = { id: string; category: string; associated_object_type: string; associated_object_id: string; created_at: string };

/**
 * Verifies an Increase webhook: HMAC-SHA256 with the endpoint's secret over `${webhook-id}.${webhook-timestamp}.${body}`,
 * base64, sent as "v1,<sig>" (several, space separated, while a secret rotates). Older than five minutes is rejected.
 */
export function verifyIncreaseEvent(
  rawBody: string, h: { id: string | null; timestamp: string | null; signature: string | null }, secret: string | null, now = Date.now(),
): IncreaseEvent {
  if (!secret) throw new Error("Missing Increase webhook secret");
  if (!h.id || !h.timestamp || !h.signature) throw new Error("Missing webhook headers");
  if (Math.abs(now / 1000 - Number(h.timestamp)) > 300) throw new Error("Webhook too old");
  const expected = createHmac("sha256", secret).update(`${h.id}.${h.timestamp}.${rawBody}`).digest();
  const ok = h.signature.split(" ").map((x) => x.split(",")).filter(([v]) => v === "v1").some(([, sig]) => {
    const given = Buffer.from(sig ?? "", "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) throw new Error("Invalid signature");
  return JSON.parse(rawBody) as IncreaseEvent;
}
