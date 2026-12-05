import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { IncreaseError, increaseConfig, increaseRequest, type IncreaseConfig } from "./increase";
import { paymentAlert } from "./payment-alerts";

/**
 * Keeps each lease's security deposit money in the Deposit Trust account.
 * lease_trust_position() says what the ledger applied to DEPOSIT charges from money that is on Increase (target),
 * what arrived straight in trust (landed), and what the app already moved (moved). The difference is moved with an
 * Increase account transfer (free and instant). Each transfer row has its own idempotency key and a resend reuses
 * it, so a retried transfer never moves money twice.
 */
type Db = ReturnType<typeof supabaseAdmin>;
type Row = { id: string; amount: number; status: string; idempotency_key: string; created_at: string };
export type TrustResult = "moved" | "balanced" | "waiting" | "failed";
const STALE_MS = 10 * 60 * 1000;
const cents = (n: number) => Math.round(Number(n) * 100);

type Sent = "complete" | "pending" | "failed" | "rejected";

/**
 * Sends (or re-sends, with the same idempotency key, so a transfer that actually went through isn't repeated) one
 * transfer row. "rejected" means Increase definitely refused it and nothing moved.
 */
async function send(db: Db, cfg: IncreaseConfig, leaseId: string, r: Row): Promise<Sent> {
  const c = cents(r.amount);
  const toTrust = c > 0;
  try {
    const t = await increaseRequest<{ id: string; status: string }>(cfg, "POST", "/account_transfers", {
      account_id: toTrust ? cfg.operating : cfg.trust,
      destination_account_id: toTrust ? cfg.trust : cfg.operating,
      amount: Math.abs(c),
      description: (toTrust ? `Security deposit to trust, lease ${leaseId}` : `Security deposit back to operating, lease ${leaseId}`).slice(0, 200),
    }, r.idempotency_key);
    // pending_approval / pending_submission are waiting on Increase (or on you approving it there), not failures.
    const status: Sent = t.status === "complete" ? "complete" : /canceled|rejected|returned/.test(t.status) ? "rejected" : "pending";
    await db.from("trust_transfers").update({ status: status === "rejected" ? "superseded" : status, increase_transfer_id: t.id, error: status === "rejected" ? `Increase status: ${t.status}` : null }).eq("id", r.id);
    return status;
  } catch (e) {
    const definite = e instanceof IncreaseError && e.status >= 400 && e.status < 500 && e.status !== 409 && e.status !== 429;
    await db.from("trust_transfers").update({ status: definite ? "superseded" : "failed", error: (e as Error).message }).eq("id", r.id);
    return definite ? "rejected" : "failed";
  }
}

const alertFailed = (leaseId: string, detail: string) => paymentAlert({
  key: `trust-${leaseId}`, priority: "high", link: `/leases/${leaseId}`,
  headline: "A security deposit move to or from the trust account failed", detail,
});

export async function reconcileLease(leaseId: string, cfg?: IncreaseConfig | null): Promise<TrustResult> {
  const db = supabaseAdmin();
  const c = cfg ?? (await increaseConfig());
  if (!c) return "waiting";
  if (!c.operating || !c.trust) {
    await alertFailed(leaseId, "Pick the Operating and Deposit Trust accounts on the Settings page.");
    return "failed";
  }
  const load = async () => ((await db.from("trust_transfers").select("id, amount, status, idempotency_key, created_at").eq("lease_id", leaseId)).data ?? []) as Row[];

  // Finish any earlier transfer that didn't complete before working out a new one. One Increase definitely
  // refused is set aside and the amount worked out again, so the lease never gets stuck on it.
  for (const t of await load()) {
    const stale = Date.now() - new Date(t.created_at).getTime() > STALE_MS;
    if (t.status === "failed" || (t.status === "pending" && stale)) {
      const r = await send(db, c, leaseId, t);
      if (r === "pending") return "waiting";
      if (r === "failed") return "failed";
    } else if (t.status === "pending") return "waiting";
  }

  const { data: pos, error } = await db.rpc("lease_trust_position", { p_lease: leaseId }).single();
  if (error) throw new Error(error.message);
  const p = pos as { target: number; landed: number; moved: number };
  const delta = cents(p.target) - cents(p.landed) - cents(p.moved);
  if (delta === 0) return "balanced";

  const n = (await load()).length;
  const { data: row, error: e2 } = await db.from("trust_transfers")
    .insert({ lease_id: leaseId, amount: delta / 100, idempotency_key: `trust-${leaseId}-${n + 1}` })
    .select("id, amount, status, idempotency_key, created_at").single();
  if (e2) {
    if (/duplicate|unique/i.test(e2.message)) return "waiting"; // another run is on it
    throw new Error(e2.message);
  }
  const r = await send(db, c, leaseId, row as Row);
  if (r === "failed" || r === "rejected") {
    await alertFailed(leaseId, r === "rejected"
      ? "Increase refused the transfer (for example not enough money in the account). It will be worked out again each morning."
      : "It will be retried each morning. Check the Increase connection on Settings.");
    return "failed";
  }
  return r === "complete" ? "moved" : "waiting";
}

/**
 * Every live lease, every lease ended in the last 120 days, and any lease with an unfinished transfer. Checking all
 * of them (not just ones with new money) catches deposit money that moves when an old payment is voided or reapplied.
 */
export async function reconcileRecent() {
  const db = supabaseAdmin();
  const cfg = await increaseConfig();
  const out: Record<TrustResult, number> = { moved: 0, balanced: 0, waiting: 0, failed: 0 };
  if (!cfg) return { skipped: "Increase not connected" };
  const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
  const { data: live } = await db.from("leases").select("id").or(`status.in.(active,eviction),end_date.gte.${since}`);
  const { data: moves } = await db.from("trust_transfers").select("lease_id").in("status", ["pending", "failed"]);
  const ids = Array.from(new Set([...(live ?? []).map((l) => l.id), ...(moves ?? []).map((m) => m.lease_id)]));
  for (const id of ids) {
    try { out[await reconcileLease(id, cfg)]++; } catch { out.failed++; }
  }
  return out;
}
