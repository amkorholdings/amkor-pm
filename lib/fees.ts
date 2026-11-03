import type { MethodPreview } from './stripe';

// Tenant-paid card fee (a credit card surcharge).
// Card network rules allow a surcharge on credit cards only, never on debit or prepaid cards. Visa caps it at the
// lower of 3% and the merchant's own cost of taking the card (for Stripe, 2.9% + 30 cents), so the fee is the
// lower of the percent set on the Settings page and that cost. Bank (ACH) payments are free. The fee must be shown
// before the tenant confirms and listed separately on the receipt; the portal and the Stripe payment description
// both do that.

export type CardCost = { percent: number; fixed: number };

export function isSurchargeable(m: MethodPreview): boolean {
  return m.type === 'card' && m.card?.funding === 'credit';
}

// Fee in dollars for a base amount in dollars. Rounded to the nearest cent.
export function cardFee(base: number, m: MethodPreview, percent: number, cost: CardCost): number {
  if (!isSurchargeable(m) || percent <= 0) return 0;
  const byPercent = Math.round(base * percent) / 100;
  const byCost = Math.round(base * cost.percent + cost.fixed * 100) / 100;
  return Math.min(byPercent, byCost);
}

export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

// Parses an amount the tenant typed ("1,004.15", "$975") into dollars, or null if it isn't a usable amount.
export function parseAmount(input: unknown): number | null {
  const n = Number(String(input ?? '').replace(/[$,\s]/g, ''));
  if (!Number.isFinite(n) || n < 1 || n > 50000) return null;
  return Math.round(n * 100) / 100;
}

export function money(n: number): string {
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}
