/**
 * Tenant-paid credit card surcharge. All amounts in cents.
 *
 * Card network rules allow a surcharge on credit cards only (never debit or prepaid), at most 3%, and never more
 * than the merchant's own cost of taking the card (Stripe: 2.9% + 30¢). So the fee is the lower of the percent set
 * on the Settings page and that cost. Bank (ACH) payments and debit cards are free. The fee is shown before the
 * tenant confirms and listed separately on the receipt.
 */
export type CardCost = { percent: number; fixed: number };
export type FeeSettings = { percent: number; cost: CardCost };
export type Preview = { type: string; card?: { funding?: string | null } | null };

export const MAX_FEE_PERCENT = 3;

export function isSurchargeable(m: Preview): boolean {
  return m.type === "card" && m.card?.funding === "credit";
}

export function surchargeCents(baseCents: number, m: Preview, f: FeeSettings): number {
  if (!Number.isInteger(baseCents) || baseCents <= 0) throw new Error("amount must be a positive whole number of cents");
  const pct = Math.min(Math.max(f.percent, 0), MAX_FEE_PERCENT);
  if (!isSurchargeable(m) || pct === 0) return 0;
  const byPercent = Math.round((baseCents * pct) / 100);
  const byCost = Math.round((baseCents * f.cost.percent) / 100 + f.cost.fixed * 100);
  return Math.min(byPercent, byCost);
}

export const toCents = (dollars: number | string) => Math.round(Number(String(dollars).replace(/[$,]/g, "")) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
