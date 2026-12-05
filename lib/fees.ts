/**
 * Convenience fees — the payer covers every Stripe fee so Amkor nets the full amount.
 * Same formulas as the amkorholdings.com/pay page (2026-10-23). All values in cents.
 *
 *   card: Stripe 2.9% + 30¢, grossed up on the total
 *   ach : Stripe 0.8% capped at $5 + $1.50 Financial Connections verification, grossed up; min $2.49, max $6.50
 */
export type PayMethod = "card" | "ach";

export function feeCents(baseCents: number, method: PayMethod): number {
  if (!Number.isInteger(baseCents) || baseCents <= 0) throw new Error("amount must be a positive whole number of cents");
  if (method === "card") return Math.ceil((baseCents + 30) / 0.971) - baseCents;
  return Math.max(249, Math.min(650, Math.ceil((baseCents + 150) / 0.992) - baseCents));
}

export function quote(baseCents: number, method: PayMethod) {
  const fee = feeCents(baseCents, method);
  return { baseCents, feeCents: fee, totalCents: baseCents + fee };
}

export const toCents = (dollars: number | string) => Math.round(Number(String(dollars).replace(/[$,]/g, "")) * 100);
export const fromCents = (c: number) => (c / 100).toFixed(2);
