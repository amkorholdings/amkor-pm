import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { readDepositReceipt, readerConfigured, type ReceiptRead } from "./receipt-reader";
import { ingest } from "./comms";
import { audit } from "./audit";
import { money, today, date as fmtDate } from "./format";

/**
 * A tenant's shared-branch deposit receipt goes: received -> read by Claude -> posted when everything agrees
 * (posted_unverified) -> matched against the bank feed (verified). Anything that disagrees goes to a person.
 * Payments are never voided automatically.
 */
type Db = ReturnType<typeof supabaseAdmin>;
type Method = "cash" | "money_order" | "check";
type Obj = Record<string, unknown>;

type Receipt = {
  id: string; tenant_id: string; lease_id: string; unit_id: string | null; document_id: string | null;
  claimed_amount: number | null; claimed_date: string | null;
  extracted_amount: number | null; extracted_date: string | null; extracted_account_last4: string | null; extracted_institution: string | null;
  confidence: number | null; status: string; payment_id: string | null; bank_transaction_id: string | null; attention_id: string | null;
  tenants: { first_name: string; last_name: string } | null;
  lease_documents: { storage_path: string | null } | null;
};

export const AUTO_CONFIDENCE = 0.8;
const MATCH_DAYS_BEFORE = 1;
const MATCH_DAYS_AFTER = 7;
const STALE_READING_MIN = 10;

const cents = (n: number | string) => Math.round(Number(n) * 100);
const centsStr = (c: number) => (c / 100).toFixed(2);
const digitsOf = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");
const nameOf = (r: Receipt) => (r.tenants ? `${r.tenants.first_name} ${r.tenants.last_name}`.trim() : "Tenant");
export const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

async function load(db: Db, id: string): Promise<Receipt | null> {
  const { data } = await db.from("deposit_receipts").select("*, tenants(first_name, last_name), lease_documents(storage_path)").eq("id", id).maybeSingle();
  return (data as Receipt | null) ?? null;
}

async function resolveAttention(db: Db, id: string | null | undefined, resolution: string) {
  if (!id) return;
  await db.from("attention_items").update({ status: "done", resolved_at: new Date().toISOString(), resolution }).eq("id", id).eq("status", "open");
}

/** A note on the tenant's timeline and (optionally) an attention item, which is remembered on the receipt. */
async function note(db: Db, r: Receipt, event: string, subject: string, body: string, attention?: { headline: string; detail?: string; priority: "low" | "normal" | "high"; link: string }) {
  const out = await ingest({
    provider: "receipt", provider_id: `${r.id}:${event}`, channel: "note", direction: "internal", agent: "Payments",
    subject, body, person_name: nameOf(r), tenant_id: r.tenant_id, attention: attention ?? null,
  });
  if (out.attention_id) await db.from("deposit_receipts").update({ attention_id: out.attention_id }).eq("id", r.id);
  return out;
}

const methodFor = (t: string | null | undefined): Method => (t === "money_order" ? "money_order" : t === "check" || t === "cashiers_check" ? "check" : "cash");

/** Decides whether a read is safe to post by itself. Everything must agree; the reasons say what did not. */
export function decide(r: Pick<Receipt, "claimed_amount" | "claimed_date">, read: ReceiptRead, unitAccount: string | null, settings: { autopost: boolean; max: number }, todayIso: string) {
  const reasons: string[] = [];
  let lowConfidence = false;
  if (read.confidence < AUTO_CONFIDENCE) { reasons.push(`Reader confidence ${Math.round(read.confidence * 100)}% is below ${Math.round(AUTO_CONFIDENCE * 100)}%`); lowConfidence = true; }
  if (read.amount == null) { reasons.push("The amount could not be read"); lowConfidence = true; }
  else {
    if (r.claimed_amount != null && Math.abs(cents(read.amount) - cents(r.claimed_amount)) > 1) reasons.push(`Tenant entered ${money(r.claimed_amount)} but the receipt reads ${money(read.amount)}`);
    if (cents(read.amount) > cents(settings.max)) reasons.push(`${money(read.amount)} is above the auto-post limit of ${money(settings.max)}`);
  }
  const acct = digitsOf(unitAccount);
  if (acct && read.account_last4 && !acct.endsWith(read.account_last4)) reasons.push(`Receipt account ends in ${read.account_last4}, but this unit's account is …${acct.slice(-4)}`);
  if (read.date) {
    if (read.date > todayIso) reasons.push(`Receipt date ${fmtDate(read.date)} is in the future`);
    else if (r.claimed_date && Math.abs(daysBetween(r.claimed_date, read.date)) > 3) reasons.push(`Tenant entered ${fmtDate(r.claimed_date)} but the receipt is dated ${fmtDate(read.date)}`);
  }
  if (!settings.autopost) reasons.push("Auto-posting is turned off in Settings");
  return { ok: reasons.length === 0, reasons, lowConfidence };
}

async function markManual(db: Db, r: Receipt, error: string) {
  await db.from("deposit_receipts").update({ status: "manual", read_error: error.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", r.id);
  await note(db, r, "read_failed", "Deposit receipt could not be read", `The uploaded deposit receipt could not be read automatically: ${error}`, {
    headline: `Deposit receipt needs a human: ${nameOf(r)}`, detail: error.slice(0, 300), priority: "high", link: `/tenants/${r.tenant_id}`,
  });
  await audit("system:receipt-reader", "receipt.manual", "deposit_receipts", r.id, { error });
}

/**
 * Reads one receipt and posts the payment if everything checks out. Safe to call repeatedly: a receipt that already has a
 * payment is returned untouched, and only one caller can claim a receipt for reading.
 */
export async function processDepositReceipt(id: string, opts: { force?: boolean } = {}): Promise<{ status: string; posted: boolean }> {
  const db = supabaseAdmin();
  const r0 = await load(db, id);
  if (!r0) throw new Error("Receipt not found");
  if (r0.payment_id) return { status: r0.status, posted: true };

  // Claim it: received (or, when forced from the staff page, a receipt a person is re-reading), or a read that died mid-way.
  const now = new Date().toISOString();
  const from = opts.force ? ["received", "manual", "mismatch", "reading"] : ["received"];
  let { data: claimed } = await db.from("deposit_receipts").update({ status: "reading", updated_at: now }).eq("id", id).is("payment_id", null).in("status", from).select("id");
  if (!claimed?.length && !opts.force) {
    const cutoff = new Date(Date.now() - STALE_READING_MIN * 60000).toISOString();
    ({ data: claimed } = await db.from("deposit_receipts").update({ status: "reading", updated_at: now }).eq("id", id).is("payment_id", null).eq("status", "reading").lt("updated_at", cutoff).select("id"));
  }
  if (!claimed?.length) return { status: r0.status, posted: false };

  const r = (await load(db, id))!;
  if (!readerConfigured()) { await markManual(db, r, "ANTHROPIC_API_KEY is not set, so receipts cannot be read automatically"); return { status: "manual", posted: false }; }
  const path = r.lease_documents?.storage_path;
  if (!path) { await markManual(db, r, "The receipt file is missing"); return { status: "manual", posted: false }; }

  let read: ReceiptRead;
  try { read = await readDepositReceipt(path); }
  catch (e) { await markManual(db, r, e instanceof Error ? e.message : "Could not read the receipt"); return { status: "manual", posted: false }; }

  await db.from("deposit_receipts").update({
    extracted: { ...(read.raw as Obj), amount: read.amount, date: read.date, institution: read.institution, account_last4: read.account_last4, depositor: read.depositor, type: read.type, confidence: read.confidence },
    extracted_amount: read.amount, extracted_date: read.date, extracted_account_last4: read.account_last4, extracted_institution: read.institution,
    confidence: read.confidence, read_error: null, updated_at: new Date().toISOString(),
  }).eq("id", id);

  const [{ data: acct }, { data: st }] = await Promise.all([
    r.unit_id ? db.from("unit_payment_accounts").select("account_number").eq("unit_id", r.unit_id).maybeSingle() : Promise.resolve({ data: null }),
    db.from("settings").select("receipt_autopost, receipt_autopost_max").eq("id", 1).single(),
  ]);
  const settings = { autopost: st?.receipt_autopost ?? true, max: Number(st?.receipt_autopost_max ?? 3000) };
  const verdict = decide(r, read, acct?.account_number ?? null, settings, today());

  if (verdict.ok && read.amount != null) {
    await postReceiptPayment(id, { amount: read.amount, date: read.date ?? r.claimed_date ?? today(), method: methodFor(read.type), actor: "system:receipt-reader", auto: true });
    return { status: "posted_unverified", posted: true };
  }
  const status = verdict.lowConfidence ? "manual" : "mismatch";
  await db.from("deposit_receipts").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  await note(db, r, "review", "Deposit receipt needs review", `The uploaded deposit receipt was not posted automatically. ${verdict.reasons.join(". ")}.`, {
    headline: `Deposit receipt needs review: ${nameOf(r)}${read.amount != null ? ` ${money(read.amount)}` : ""}`,
    detail: verdict.reasons.join(". "), priority: "normal", link: `/payments/receipts/${id}`,
  });
  await audit("system:receipt-reader", "receipt.review", "deposit_receipts", id, { status, reasons: verdict.reasons });
  return { status, posted: false };
}

/** Posts the payment for a receipt (automatically, or from a staff action). A receipt can only ever post one payment. */
export async function postReceiptPayment(id: string, o: { amount: number; date: string; method: Method; actor: string; auto: boolean }): Promise<{ paymentId: string; already: boolean }> {
  const db = supabaseAdmin();
  const r = await load(db, id);
  if (!r) throw new Error("Receipt not found");
  if (r.payment_id) return { paymentId: r.payment_id, already: true };
  if (r.status === "rejected" || r.status === "verified") throw new Error(`This receipt is ${r.status}.`);
  if (cents(o.amount) <= 0) throw new Error("Amount must be greater than zero");

  const reference = `receipt:${id}`;
  const notes = `${o.auto ? "Posted from the tenant's uploaded deposit receipt" : `Posted by ${o.actor} from the tenant's uploaded deposit receipt`} — pending bank verification`;
  let paymentId: string;
  const ins = await db.from("payments").insert({
    lease_id: r.lease_id, tenant_id: r.tenant_id, amount: o.amount, payment_date: o.date, method: o.method, reference, source: "receipt", notes,
  }).select("id").single();
  if (ins.error) {
    // The unique reference means another call (or an earlier attempt that died before linking) already posted it.
    const { data: existing } = await db.from("payments").select("id").eq("reference", reference).eq("source", "receipt").maybeSingle();
    if (!existing) throw new Error(ins.error.message);
    paymentId = existing.id;
  } else paymentId = ins.data.id;

  await db.from("deposit_receipts").update({ status: "posted_unverified", payment_id: paymentId, read_error: null, updated_at: new Date().toISOString() }).eq("id", id).is("payment_id", null);
  await resolveAttention(db, r.attention_id, o.auto ? "Posted automatically" : `Posted by ${o.actor}`);
  await note(db, r, "posted", "Deposit receipt posted",
    `${money(o.amount)} (${o.method.replace("_", " ")}, ${fmtDate(o.date)}) was posted from the tenant's deposit receipt${o.auto ? " automatically" : ` by ${o.actor}`}. It will be confirmed against the bank feed.`,
    o.auto ? { headline: `Deposit receipt posted: ${nameOf(r)} ${money(o.amount)} (awaiting bank match)`, priority: "low", link: `/payments/receipts/${id}` } : undefined);
  await audit(o.actor, "receipt.post", "deposit_receipts", id, { paymentId, amount: o.amount, date: o.date, method: o.method, auto: o.auto });
  return { paymentId, already: false };
}

/** Staff decision: this receipt is not accepted. A payment that was already posted is never voided here. */
export async function rejectReceipt(id: string, reason: string, actor: string) {
  const db = supabaseAdmin();
  const r = await load(db, id);
  if (!r) throw new Error("Receipt not found");
  if (r.payment_id) throw new Error("A payment was already posted from this receipt. Void that payment on the lease first if it is wrong.");
  await db.from("deposit_receipts").update({ status: "rejected", read_error: reason.slice(0, 500), updated_at: new Date().toISOString() }).eq("id", id).is("payment_id", null);
  await resolveAttention(db, r.attention_id, `Rejected by ${actor}`);
  await note(db, r, "rejected", "Deposit receipt rejected", `The uploaded deposit receipt was not accepted by ${actor}: ${reason}`);
  await audit(actor, "receipt.reject", "deposit_receipts", id, { reason });
}

/** Receipts uploaded but never read (the upload request died), or whose read stalled, are picked up again. */
export async function processPendingReceipts(): Promise<number> {
  const db = supabaseAdmin();
  const fresh = new Date(Date.now() - 5 * 60000).toISOString();
  const stale = new Date(Date.now() - STALE_READING_MIN * 60000).toISOString();
  const { data } = await db.from("deposit_receipts").select("id")
    .or(`and(status.eq.received,created_at.lt.${fresh}),and(status.eq.reading,updated_at.lt.${stale})`).is("payment_id", null).limit(20);
  let n = 0;
  for (const row of data ?? []) {
    try { await processDepositReceipt(row.id); n++; } catch { /* the next run tries again */ }
  }
  return n;
}

/**
 * Looks for each posted receipt on the bank feed. A matching deposit verifies it; if none shows up within a week of the
 * receipt date, a person is told to check for fraud. The payment itself is left alone.
 */
export async function matchDepositReceipts(): Promise<{ checked: number; verified: number; notFound: number; skipped?: string }> {
  const db = supabaseAdmin();
  const { data: accounts } = await db.from("bank_accounts").select("id, purpose");
  if (!accounts?.length) return { checked: 0, verified: 0, notFound: 0, skipped: "No bank accounts are connected" };
  const preferred = accounts.filter((a) => a.purpose === "shared_branch_deposits");
  const accountIds = (preferred.length ? preferred : accounts).map((a) => a.id as string);

  // Only call a deposit "not found" while the feed is actually being kept up to date.
  const since = new Date(Date.now() - 3 * 86400000).toISOString();
  const { data: items } = await db.from("plaid_items").select("id").eq("status", "active").gt("last_synced_at", since).limit(1);
  const feedFresh = (items ?? []).length > 0;

  const { data: rows } = await db.from("deposit_receipts")
    .select("*, tenants(first_name, last_name), payments(id, amount, payment_date, notes, voided_at, returned_at)")
    .in("status", ["posted_unverified", "mismatch", "manual", "not_found"]).not("payment_id", "is", null).is("bank_transaction_id", null).order("created_at").limit(500);
  const { data: linked } = await db.from("deposit_receipts").select("bank_transaction_id").not("bank_transaction_id", "is", null);
  const taken = new Set((linked ?? []).map((l) => l.bank_transaction_id as string));

  const today0 = today();
  let verified = 0, notFound = 0;
  type Row = Receipt & { payments: { id: string; amount: number; payment_date: string; notes: string | null; voided_at: string | null; returned_at: string | null } | null };
  for (const r of (rows ?? []) as Row[]) {
    const p = r.payments;
    if (!p || p.voided_at || p.returned_at) continue;
    const amt = cents(p.amount);
    const day = p.payment_date ?? r.extracted_date ?? r.claimed_date ?? today0;
    const { data: cands } = await db.from("bank_transactions").select("id, posted_date")
      .in("bank_account_id", accountIds).eq("pending", false).not("status", "in", "(excluded,transfer)")
      .gte("amount", centsStr(amt - 1)).lte("amount", centsStr(amt + 1))
      .gte("posted_date", addDays(day, -MATCH_DAYS_BEFORE)).lte("posted_date", addDays(day, MATCH_DAYS_AFTER)).order("posted_date");
    // Closest to the receipt date first.
    const ordered = (cands ?? []).slice().sort((a, b) => Math.abs(daysBetween(day, a.posted_date)) - Math.abs(daysBetween(day, b.posted_date)));

    let hit: { id: string; posted_date: string } | null = null;
    for (const c of ordered) {
      if (taken.has(c.id)) continue;
      const { data: got, error } = await db.from("deposit_receipts").update({ bank_transaction_id: c.id, status: "verified", updated_at: new Date().toISOString() })
        .eq("id", r.id).is("bank_transaction_id", null).select("id");
      if (error) { taken.add(c.id); continue; } // another receipt took it first
      if (!got?.length) break;
      taken.add(c.id); hit = c; break;
    }
    if (hit) {
      verified++;
      await db.from("payments").update({ notes: `${p.notes ?? ""} · verified against bank on ${fmtDate(hit.posted_date)}`.trim() }).eq("id", p.id);
      await db.from("bank_transactions").update({ status: "posted" }).eq("id", hit.id);
      await resolveAttention(db, r.attention_id, "Found on the bank feed");
      await note(db, r, "verified", "Deposit verified against the bank", `The ${money(p.amount)} deposit was found on the bank feed (posted ${fmtDate(hit.posted_date)}).`);
      await audit("system:receipt-match", "receipt.verified", "deposit_receipts", r.id, { bank_transaction_id: hit.id, posted_date: hit.posted_date });
      continue;
    }
    if (r.status !== "not_found" && feedFresh && today0 > addDays(day, MATCH_DAYS_AFTER)) {
      notFound++;
      await db.from("deposit_receipts").update({ status: "not_found", updated_at: new Date().toISOString() }).eq("id", r.id);
      await resolveAttention(db, r.attention_id, "Superseded: not found on bank statement");
      const headline = `Deposit receipt NOT found on bank statement: ${nameOf(r)} ${money(p.amount)} — check for fraud before relying on this payment`;
      await note(db, r, "not_found", "Deposit not found on the bank statement",
        `The ${money(p.amount)} deposit receipt (dated ${fmtDate(day)}) was not found on the bank feed within ${MATCH_DAYS_AFTER} days. The payment is still posted; please check before relying on it.`,
        { headline, detail: "The payment stays posted until you void it. Compare the receipt to the credit union's own records.", priority: "high", link: `/payments/receipts/${r.id}` });
      await audit("system:receipt-match", "receipt.not_found", "deposit_receipts", r.id, { amount: p.amount, date: day });
    }
  }
  return { checked: (rows ?? []).length, verified, notFound };
}

/** If the bank later removes a transaction that verified a receipt (a returned or reversed deposit), the receipt is no longer verified. */
export async function unverifyReceiptsForRemoved(plaidTransactionIds: string[]) {
  if (!plaidTransactionIds.length) return;
  const db = supabaseAdmin();
  const { data: txs } = await db.from("bank_transactions").select("id").in("plaid_transaction_id", plaidTransactionIds);
  if (!txs?.length) return;
  const { data: hit } = await db.from("deposit_receipts").select("id").in("bank_transaction_id", txs.map((t) => t.id)).eq("status", "verified");
  for (const h of hit ?? []) {
    await db.from("deposit_receipts").update({ status: "not_found", bank_transaction_id: null, updated_at: new Date().toISOString() }).eq("id", h.id);
    const r = await load(db, h.id);
    if (!r) continue;
    await note(db, r, "unverified", "Verified deposit was removed by the bank", "The bank removed the transaction that confirmed this deposit.", {
      headline: `Verified deposit was REMOVED by the bank: ${nameOf(r)} — check for fraud before relying on this payment`,
      detail: "The transaction that confirmed this receipt is gone from the bank feed.", priority: "high", link: `/payments/receipts/${h.id}`,
    });
  }
}
