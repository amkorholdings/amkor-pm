import "server-only";
import { supabaseAdmin } from "../supabase/admin";

/**
 * Delta sync from Buildium while both systems are in use.
 * Input: one record per lease, captured from Buildium's web API by scripts/buildium-delta-collect.js:
 *   { Id, Rent, LeaseEndDate, balance: {AccountBalance}, recurring: [...recurringTransactions], ledger: [...ledgerByDate rows] }
 * For every lease amkor-pm knows (leases.buildium_id):
 *   - charges / payments / credits present in Buildium but not here are added (matched by Buildium transaction id)
 *   - imported rows that Buildium no longer has (deleted there) are voided here
 *   - "Reversed Payment" rows mark the original payment returned
 *   - recurring rules are replaced with Buildium's recurring transactions (frequency, next date, amount)
 * Buildium's own late fees and its prepayment bookkeeping rows are ignored: amkor-pm computes those itself.
 */

type Entry = { Id: number; Date: string; TransactionType: string; Memo?: string; Amount: number; PaymentMethodId?: number; CheckNumber?: string; ReversedTransactionId?: number | null; Entries?: { Name?: string; Amount?: number }[] };
type Recurring = { Id: number; NextChargeDate: string; TransactionType: string; Memo?: string; GLAccountName?: string; Frequency?: string; Amount: number; IsExpiredLeaseTransaction?: boolean };
export type DeltaLease = { Id: number; Rent?: number; LeaseEndDate?: string; balance?: { AccountBalance?: number; PrepaymentsBalance?: number }; recurring?: Recurring[]; ledger?: Entry[] };
export type DeltaDump = { exported_at?: string; leases: DeltaLease[] };

const SRC = "import:buildium";
const srcOf = (id: number) => `${SRC} #${id}`;
const refOf = (id: number) => `buildium:${id}`;
const methodOf = (pm?: number): string => ({ 10001: "ach", 10002: "card", 1: "cash", 2: "check", 4: "money_order", 6: "money_order", 8: "cash" } as Record<number, string>)[pm ?? 0] ?? "other";
const freqOf = (f?: string) => /week/i.test(f ?? "") ? "weekly" : /year|annual/i.test(f ?? "") ? "yearly" : /quarter/i.test(f ?? "") ? "quarterly" : "monthly";
const mtm = (d?: string) => !d || d >= "2050-01-01";
function categoryOf(memo: string, gl: string): string {
  const m = `${memo} ${gl}`.toLowerCase();
  if (/late fee/.test(m)) return "LATE_FEE";
  if (/returned payment|nsf/.test(m)) return "NSF_FEE";
  if (/deposit/.test(m)) return "DEPOSIT";
  if (/pet/.test(m)) return "PET_RENT";
  if (/court|filing|eviction|legal/.test(m)) return "COURT_FEE";
  if (/water|sewer|electric|utilit|trash/.test(m)) return "UTILITY";
  if (/repair|damage|maint|clean/.test(m)) return "MAINT";
  if (/eft|cc |credit card|convenience/.test(m)) return "OTHER";
  if (/lot rent/.test(m)) return "LOT_RENT";
  if (/rent/.test(m)) return "RENT";
  return "OTHER";
}
const skipCharge = (memo: string) => /prepayment/i.test(memo.trim()); // Buildium's prepayment bookkeeping nets to zero; everything else is real

export async function syncBuildiumDelta(dump: DeltaDump, opts: { dryRun?: boolean } = {}) {
  const db = supabaseAdmin();
  const sum = { leases: 0, charges_added: 0, native_matched: 0, native_voided: 0, native_voided_amount: 0, payments_added: 0, credits_added: 0, voided: 0, returned: 0, rules_replaced: 0, rent_updated: 0, adjustments_removed: 0 as number, balance_mismatch: [] as string[], warnings: [] as string[], debug: [] as string[] };
  const { data: leases } = await db.from("leases").select("id, buildium_id, rent_amount, rent_frequency, end_date, status, lease_tenants(tenant_id, is_primary)").not("buildium_id", "is", null);
  const byBid = new Map((leases ?? []).map((l) => [String(l.buildium_id), l]));

  for (const bl of dump.leases) {
    const lease = byBid.get(String(bl.Id));
    if (!lease) { sum.warnings.push(`Buildium lease ${bl.Id} not in amkor-pm (new lease? run a full import for new leases)`); continue; }
    sum.leases++;
    const leaseId = lease.id as string;
    const tenantId = (lease.lease_tenants as { tenant_id: string; is_primary: boolean }[] | null)?.find((t) => t.is_primary)?.tenant_id ?? null;

    // ---- ledger rows: what Buildium has vs what we have
    const [{ data: ourCharges, error: ourChargesErr }, { data: ourPayments }, { data: ourCredits }, { data: nativeCharges }] = await Promise.all([
      db.from("charges").select("id, source, voided_at").eq("lease_id", leaseId).like("source", `${SRC}*`),
      db.from("payments").select("id, reference, returned_at, voided_at").eq("lease_id", leaseId).like("reference", "buildium:*"),
      db.from("credits").select("id, source, voided_at").eq("lease_id", leaseId).like("source", `${SRC}*`),
      // Charges amkor-pm posted itself on this Buildium lease (before 0017 stopped that). Buildium is the book of record:
      // a Buildium charge with the same date + amount takes the native row over (nothing deleted, no duplicate);
      // native rows Buildium never charged are voided with a reason (kept on the ledger history).
      db.from("charges").select("id, amount, due_date, description").eq("lease_id", leaseId).in("source", ["recurring", "late_fee"]).is("voided_at", null),
    ]);
    const natives = [...(nativeCharges ?? [])];
    const claims: { id: string; source: string }[] = [];
    // Only rows that carry a Buildium transaction id take part (not the cutover balance adjustments).
    const idSrc = /^import:buildium #\d+$/, idRef = /^buildium:\d+$/;
    const ourChargeRows = (ourCharges ?? []).filter((c) => idSrc.test(c.source));
    const ourPaymentRows = (ourPayments ?? []).filter((p) => idRef.test(p.reference ?? ""));
    const ourCreditRows = (ourCredits ?? []).filter((c) => idSrc.test(c.source));
    const haveCharge = new Map(ourChargeRows.map((c) => [c.source, c]));
    const havePayment = new Map(ourPaymentRows.map((p) => [p.reference, p]));
    const haveCredit = new Map(ourCreditRows.map((c) => [c.source, c]));
    const seen = new Set<string>();
    const charges: Record<string, unknown>[] = [], payments: Record<string, unknown>[] = [], credits: Record<string, unknown>[] = [];
    const reversals: { ref: string | null; date: string; amount: number; id: number; memo: string }[] = [];

    for (const e of bl.ledger ?? []) {
      const date = String(e.Date).slice(0, 10), memo = e.Memo ?? "", gl = e.Entries?.[0]?.Name ?? "", amt = Math.abs(Number(e.Amount));
      if (!amt) continue;
      switch (e.TransactionType) {
        case "Charge":
          seen.add(srcOf(e.Id));
          if (skipCharge(memo)) break;
          if (!haveCharge.has(srcOf(e.Id))) {
            const i = natives.findIndex((n) => n.due_date === date && Math.abs(Number(n.amount) - amt) < 0.005);
            if (i >= 0) { claims.push({ id: natives[i].id, source: srcOf(e.Id) }); natives.splice(i, 1); break; }
          }
          if (!haveCharge.has(srcOf(e.Id))) charges.push({ lease_id: leaseId, category: categoryOf(memo, gl), description: memo || gl || "Charge", amount: amt, due_date: date, source: srcOf(e.Id) });
          break;
        case "Payment":
          seen.add(refOf(e.Id));
          if (!havePayment.has(refOf(e.Id))) payments.push({ lease_id: leaseId, amount: amt, payment_date: date, method: methodOf(e.PaymentMethodId), reference: refOf(e.Id), notes: [memo, e.CheckNumber ? `check #${e.CheckNumber}` : null].filter(Boolean).join(" · "), source: SRC, tenant_id: tenantId });
          break;
        case "Reversed Payment": // a returned / bounced payment; ledgerByDate rarely carries ReversedTransactionId, so match by amount
          reversals.push({ ref: e.ReversedTransactionId ? refOf(e.ReversedTransactionId) : null, date, amount: amt, id: e.Id, memo });
          seen.add(srcOf(e.Id));
          break;
        case "Applied Deposit": // Buildium moves the held deposit onto the ledger (e.g. at possession/move-out) — a credit here
        case "Credit":
          seen.add(srcOf(e.Id));
          if (!haveCredit.has(srcOf(e.Id))) credits.push({ lease_id: leaseId, category: e.TransactionType === "Applied Deposit" ? "DEPOSIT" : categoryOf(memo, gl), description: memo || (e.TransactionType === "Applied Deposit" ? "Deposit applied" : "Credit"), amount: amt, credit_date: date, source: srcOf(e.Id) });
          break;
      }
    }
    // Rows we imported that Buildium has since deleted → void here.
    const gone = {
      charges: ourChargeRows.filter((c) => !c.voided_at && !seen.has(c.source)).map((c) => c.id),
      payments: ourPaymentRows.filter((p) => !p.voided_at && !seen.has(p.reference)).map((p) => p.id),
      credits: ourCreditRows.filter((c) => !c.voided_at && !seen.has(c.source)).map((c) => c.id),
    };
    if (charges.length + payments.length + credits.length + gone.charges.length + gone.payments.length + gone.credits.length > 0 && sum.debug.length < 12) sum.debug.push(`lease ${bl.Id}: +${charges.length}c +${payments.length}p +${credits.length}cr -${gone.charges.length}/${gone.payments.length}/${gone.credits.length}; first add: ${JSON.stringify(charges[0] ?? payments[0] ?? credits[0] ?? null)}`);
    const toReturn = reversals; // resolved after the inserts below (the payment being reversed may be new this run)

    sum.charges_added += charges.length; sum.payments_added += payments.length; sum.credits_added += credits.length;
    sum.voided += gone.charges.length + gone.payments.length + gone.credits.length; 

    // ---- recurring rules from Buildium's recurring transactions
    const rules = (bl.recurring ?? []).filter((r) => r.TransactionType === "Charge" && r.Amount > 0).map((r) => ({
      lease_id: leaseId, category: categoryOf(r.Memo ?? "", r.GLAccountName ?? ""), description: r.Memo?.trim() || r.GLAccountName || "Rent",
      amount: Number(r.Amount), day_of_month: Math.min(28, Number(String(r.NextChargeDate).slice(8, 10)) || 1),
      start_date: String(r.NextChargeDate).slice(0, 10), end_date: mtm(bl.LeaseEndDate) ? null : bl.LeaseEndDate, frequency: freqOf(r.Frequency),
    }));
    const rentTotal = Number(bl.Rent ?? 0);
    const rentFreq = rules.length ? rules.reduce((a, b) => (b.amount > a.amount ? b : a)).frequency : lease.rent_frequency;

    sum.native_matched += claims.length;
    sum.native_voided += natives.length;
    sum.native_voided_amount = Math.round((sum.native_voided_amount + natives.reduce((a, n) => a + Number(n.amount), 0)) * 100) / 100;
    if (natives.length) sum.warnings.push(`lease ${bl.Id}: amkor-pm charges not in Buildium → void: ${natives.map((n) => `${n.due_date} ${n.description} $${n.amount}`).join("; ")}`);

    if (opts.dryRun) continue;
    for (const c of claims) await db.from("charges").update({ source: c.source }).eq("id", c.id);
    if (natives.length) await db.from("charges").update({ voided_at: new Date().toISOString(), void_reason: "Not charged in Buildium (Buildium is the book of record for this lease until cutover)" }).in("id", natives.map((n) => n.id));
    // Small batches: every row re-runs the lease's allocation, so big inserts hit the statement timeout.
    const insertChunks = async (table: string, rows: Record<string, unknown>[]) => {
      for (let i = 0; i < rows.length; i += 10) { const { error } = await db.from(table).insert(rows.slice(i, i + 10)); if (error) { sum.warnings.push(`${table} ${bl.Id}: ${error.message}`); break; } }
    };
    await insertChunks("charges", charges); await insertChunks("payments", payments); await insertChunks("credits", credits);
    const now = new Date().toISOString();
    // Chunked: a long id list in one .in() exceeds the request URL limit and the update silently does nothing
    // (12/3/2026: Hush's 120 waived $0.01 late fees were not voided).
    const voidIds = async (table: string, ids: string[]) => { for (let i = 0; i < ids.length; i += 40) { const { error } = await db.from(table).update({ voided_at: now }).in("id", ids.slice(i, i + 40)); if (error) sum.warnings.push(`void ${table} ${bl.Id}: ${error.message}`); } };
    await voidIds("charges", gone.charges); await voidIds("payments", gone.payments); await voidIds("credits", gone.credits);
    // A reversal is "already applied" when a payment of that amount is already marked returned on the reversal date
    // (or a returned-payment charge carries its id). Without this, every run re-applied every historical reversal and
    // marked a different, older payment of the same amount returned each time (12/3/2026: 18 payments wrongly returned).
    const appliedOn = new Map<string, number>();
    { const { data: ret } = await db.from("payments").select("amount, returned_at").eq("lease_id", leaseId).not("returned_at", "is", null).is("voided_at", null);
      for (const p of ret ?? []) { const k = `${String(p.returned_at).slice(0, 10)}|${Number(p.amount).toFixed(2)}`; appliedOn.set(k, (appliedOn.get(k) ?? 0) + 1); } }
    for (const r of toReturn) {
      if (haveCharge.has(srcOf(r.id))) continue; // already represented as a returned-payment charge
      const rk = `${r.date}|${r.amount.toFixed(2)}`;
      if ((appliedOn.get(rk) ?? 0) > 0) { appliedOn.set(rk, appliedOn.get(rk)! - 1); continue; }
      let q = db.from("payments").select("id, payment_date").eq("lease_id", leaseId).is("returned_at", null).is("voided_at", null).lte("payment_date", r.date).order("payment_date", { ascending: false }).limit(1);
      q = r.ref ? q.eq("reference", r.ref) : q.eq("amount", r.amount);
      const { data: hit } = await q.maybeSingle();
      if (hit) { await db.from("payments").update({ returned_at: `${r.date}T12:00:00-04:00` }).eq("id", hit.id); sum.returned++; }
      else if (!(await db.from("payments").select("id").eq("lease_id", leaseId).eq("amount", r.amount).not("returned_at", "is", null).limit(1).maybeSingle()).data) {
        // No matching payment at all (not even one already marked returned): book the reversal as a debit so the balance is right.
        await db.from("charges").insert({ lease_id: leaseId, category: "NSF_FEE", description: `Returned payment: ${r.memo}`.slice(0, 200), amount: r.amount, due_date: r.date, source: srcOf(r.id) });
        sum.returned++;
      }
    }

    if (rules.length) {
      const { data: existing } = await db.from("recurring_charges").select("category, amount, frequency, start_date").eq("lease_id", leaseId).or("end_date.is.null,end_date.gte." + new Date().toISOString().slice(0, 10));
      const same = (existing ?? []).length === rules.length && rules.every((r) => (existing ?? []).some((e) => e.category === r.category && Number(e.amount) === r.amount && e.frequency === r.frequency));
      if (!same) {
        await db.from("recurring_charges").delete().eq("lease_id", leaseId);
        const { error } = await db.from("recurring_charges").insert(rules);
        if (error) sum.warnings.push(`rules ${bl.Id}: ${error.message}`); else sum.rules_replaced++;
      }
    }
    if (rentTotal > 0 && (Number(lease.rent_amount) !== rentTotal || lease.rent_frequency !== rentFreq)) {
      await db.from("leases").update({ rent_amount: rentTotal, rent_frequency: rentFreq }).eq("id", leaseId);
      sum.rent_updated++;
    }

    // ---- balance check. The cutover import forced each balance to Buildium's with an adjustment line because its
    // ledger pull was incomplete; once the full history is here that line is redundant, so drop it if that fixes the balance.
    // Buildium's AccountBalance still carries unapplied prepayments as open "Prepayment charge" rows; amkor-pm applies
    // surplus straight away, so the comparable figure is AccountBalance minus PrepaymentsBalance.
    const target = bl.balance?.AccountBalance == null ? null : Number(bl.balance.AccountBalance) - Number(bl.balance.PrepaymentsBalance ?? 0);
    if (target != null) {
      const balanceNow = async () => Number((await db.from("lease_balances").select("balance").eq("lease_id", leaseId).single()).data?.balance ?? 0);
      const diffOf = (b: number) => Math.round((Number(target) - b) * 100) / 100;
      let diff = diffOf(await balanceNow());
      if (Math.abs(diff) >= 0.05) {
        const { data: adjC } = await db.from("charges").select("id, amount").eq("lease_id", leaseId).eq("source", `${SRC} adjustment`).is("voided_at", null);
        const { data: adjK } = await db.from("credits").select("id, amount").eq("lease_id", leaseId).eq("source", `${SRC} adjustment`).is("voided_at", null);
        const adjTotal = (adjC ?? []).reduce((a, c) => a + Number(c.amount), 0) - (adjK ?? []).reduce((a, c) => a + Number(c.amount), 0);
        if (adjTotal && Math.abs(diffOf((await balanceNow()) - adjTotal)) < 0.05) {
          const now = new Date().toISOString();
          if (adjC?.length) await db.from("charges").update({ voided_at: now }).in("id", adjC.map((c) => c.id));
          if (adjK?.length) await db.from("credits").update({ voided_at: now }).in("id", adjK.map((c) => c.id));
          sum.adjustments_removed = (sum.adjustments_removed ?? 0) + 1;
          diff = diffOf(await balanceNow());
        }
      }
      if (Math.abs(diff) >= 0.05) sum.balance_mismatch.push(`lease ${bl.Id}: Buildium ${target} vs amkor-pm ${Number(target) - diff} (diff ${diff})`);
    }
  }
  return sum;
}
