/**
 * Tenant-paid processing fees. All amounts in cents. Each payment type has its own fee, set on the Settings page:
 *
 *  - Credit card: a surcharge. Card network rules cap it at 3% and at the merchant's own cost of taking the card
 *    (Stripe: 2.9% + 30¢), so the fee is the lowest of the setting, 3% and that cost.
 *  - Bank account (ACH): a percent (worked out on the total, so it covers Stripe's fee on the fee too), with an
 *    optional cap, plus an optional flat amount. Defaults match Stripe's ACH price: 0.8%, at most $5.
 *  - Debit and prepaid cards: an optional flat amount only (card networks don't allow a percentage surcharge on
 *    debit). Defaults to $0.
 *
 * Bank and debit fees aren't charged on homes in the states listed in "no extra fee states" (Oregon by default:
 * ORS 90.302 only lets a landlord pass on credit card fees). The fee is shown before the tenant confirms and
 * listed separately on the receipt.
 */
export type CardCost = { percent: number; fixed: number };
export type FeeSettings = {
  percent: number; // credit card surcharge %
  cost: CardCost; // what a credit card costs you
  bank: { percent: number; fixed: number; cap: number | null };
  debitFixed: number;
  noExtraFeeStates: string[];
};
export type Preview = { type: string; card?: { funding?: string | null } | null };
export type FeeKind = "credit" | "bank" | "debit";

export const MAX_FEE_PERCENT = 3;
export const DEFAULT_FEES: FeeSettings = {
  percent: 0, cost: { percent: 2.9, fixed: 0.3 }, bank: { percent: 0.8, fixed: 0, cap: 5 }, debitFixed: 0, noExtraFeeStates: ["OR"],
};

export function feeKind(m: Preview): FeeKind | null {
  if (m.type === "us_bank_account") return "bank";
  if (m.type !== "card") return null;
  if (m.card?.funding === "credit") return "credit";
  if (m.card?.funding === "debit" || m.card?.funding === "prepaid") return "debit";
  return null; // unknown card type: no fee
}

export function tenantFeeCents(baseCents: number, m: Preview, f: FeeSettings, state?: string | null): number {
  if (!Number.isInteger(baseCents) || baseCents <= 0) throw new Error("amount must be a positive whole number of cents");
  const kind = feeKind(m);
  const exempt = !!state && f.noExtraFeeStates.map((s) => s.trim().toUpperCase()).includes(state.trim().toUpperCase());
  if (kind === "credit") {
    const pct = Math.min(Math.max(f.percent, 0), MAX_FEE_PERCENT);
    if (pct === 0) return 0;
    const byPercent = Math.round((baseCents * pct) / 100);
    const byCost = Math.round((baseCents * f.cost.percent) / 100 + f.cost.fixed * 100);
    return Math.min(byPercent, byCost);
  }
  if (exempt) return 0;
  if (kind === "bank") {
    const p = Math.min(Math.max(f.bank.percent, 0), 10) / 100;
    let pct = p > 0 ? Math.ceil((baseCents * p) / (1 - p)) : 0;
    if (f.bank.cap != null && f.bank.cap >= 0) pct = Math.min(pct, Math.round(f.bank.cap * 100));
    return pct + Math.round(Math.max(f.bank.fixed, 0) * 100);
  }
  if (kind === "debit") return Math.round(Math.max(f.debitFixed, 0) * 100);
  return 0;
}

export function feeLabel(kind: FeeKind | null, feeCents: number, baseCents: number): string {
  if (kind === "credit") return `Credit card surcharge (${Math.round((feeCents / baseCents) * 10000) / 100}%)`;
  if (kind === "bank") return "Bank payment processing fee";
  if (kind === "debit") return "Debit card processing fee";
  return "Processing fee";
}

/** One line for the tenant explaining what each way to pay costs, for this home. */
export function feeSummary(f: FeeSettings, state?: string | null): string {
  const exempt = !!state && f.noExtraFeeStates.map((s) => s.toUpperCase()).includes(state.toUpperCase());
  const bankPct = exempt ? 0 : f.bank.percent;
  const bankFixed = exempt ? 0 : f.bank.fixed;
  const debit = exempt ? 0 : f.debitFixed;
  const parts: string[] = [];
  parts.push(bankPct > 0 || bankFixed > 0
    ? `Bank account (ACH): ${[bankPct > 0 ? `${bankPct}%` : "", bankFixed > 0 ? `$${bankFixed.toFixed(2)}` : ""].filter(Boolean).join(" + ")}${bankPct > 0 && f.bank.cap != null ? ` (at most $${(f.bank.cap + bankFixed).toFixed(2)})` : ""}`
    : "Bank account (ACH): free");
  parts.push(debit > 0 ? `debit card: $${debit.toFixed(2)}` : "debit card: free");
  parts.push(f.percent > 0 ? `credit card: up to ${Math.min(f.percent, MAX_FEE_PERCENT)}%` : "credit card: free");
  return `Processing fees — ${parts.join(", ")}. The exact fee is shown before you pay. Paying in cash through Western Union has no fee from us.`;
}

export const toCents = (dollars: number | string) => Math.round(Number(String(dollars).replace(/[$,]/g, "")) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
