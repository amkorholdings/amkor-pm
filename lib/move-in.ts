/**
 * Move-in money, exactly as the knowledge base states it (Eric 9/25/2026):
 *  - deposit = 2 × rent (every NC home), 100% refundable
 *  - move-in on the 1st–15th: deposit + prorated rent for the rest of that month (rent/30 × days left, counting the move-in day)
 *  - move-in on the 16th or later: deposit + prorated rent + the FOLLOWING month's full rent
 *  - pet: one-time pet fee + monthly pet rent (first month's pet rent is prorated the same way)
 *  - prepaid rent (cash-only / eviction history): N months × rent, held on file — on top of everything else
 * Nothing here ever rounds a requirement down.
 */
export type Terms = {
  rent: number; deposit?: number | null; move_in_date: string; // YYYY-MM-DD
  pet_fee?: number | null; pet_rent?: number | null; prepaid_months?: number | null; lot_rent?: number | null;
};
export type ChargeLine = { category: "DEPOSIT" | "RENT" | "LOT_RENT" | "PET_FEE" | "PET_RENT" | "PREPAID"; description: string; amount: number; due_date: string };

const r2 = (n: number) => Math.round(n * 100) / 100;
const ymd = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;

export function daysLeftInMonth(moveIn: string): number {
  const [y, m, d] = moveIn.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return last - d + 1;
}
export function firstOfNextMonth(moveIn: string): string {
  const [y, m] = moveIn.split("-").map(Number);
  return ymd(new Date(Date.UTC(y, m, 1)));
}

/** Prorated amount for the move-in month. A move-in on the 1st is the full amount (no proration). */
export function prorate(monthly: number, moveIn: string): number {
  const day = Number(moveIn.split("-")[2]);
  if (day === 1) return r2(monthly);
  return r2((monthly / 30) * daysLeftInMonth(moveIn));
}

export function moveInCharges(t: Terms): ChargeLine[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.move_in_date)) throw new Error("move_in_date must be YYYY-MM-DD");
  if (!(t.rent > 0)) throw new Error("rent must be positive");
  const day = Number(t.move_in_date.split("-")[2]);
  const deposit = t.deposit ?? r2(t.rent * 2);
  const next = firstOfNextMonth(t.move_in_date);
  const lines: ChargeLine[] = [];
  if (deposit > 0) lines.push({ category: "DEPOSIT", description: "Security deposit (100% refundable)", amount: r2(deposit), due_date: t.move_in_date });
  lines.push({ category: "RENT", description: day === 1 ? "Rent — first month" : `Prorated rent — ${daysLeftInMonth(t.move_in_date)} days`, amount: prorate(t.rent, t.move_in_date), due_date: t.move_in_date });
  if (t.lot_rent && t.lot_rent > 0) lines.push({ category: "LOT_RENT", description: day === 1 ? "Lot rent — first month" : "Prorated lot rent", amount: prorate(t.lot_rent, t.move_in_date), due_date: t.move_in_date });
  if (t.pet_fee && t.pet_fee > 0) lines.push({ category: "PET_FEE", description: "Pet fee (one-time)", amount: r2(t.pet_fee), due_date: t.move_in_date });
  if (t.pet_rent && t.pet_rent > 0) lines.push({ category: "PET_RENT", description: day === 1 ? "Pet rent — first month" : "Prorated pet rent", amount: prorate(t.pet_rent, t.move_in_date), due_date: t.move_in_date });
  if (day >= 16) {
    lines.push({ category: "RENT", description: "Rent — following month (move-in after the 15th)", amount: r2(t.rent), due_date: t.move_in_date });
    if (t.lot_rent && t.lot_rent > 0) lines.push({ category: "LOT_RENT", description: "Lot rent — following month", amount: r2(t.lot_rent), due_date: t.move_in_date });
    if (t.pet_rent && t.pet_rent > 0) lines.push({ category: "PET_RENT", description: "Pet rent — following month", amount: r2(t.pet_rent), due_date: t.move_in_date });
  }
  if (t.prepaid_months && t.prepaid_months > 0) {
    lines.push({ category: "PREPAID", description: `Prepaid rent — ${t.prepaid_months} month${t.prepaid_months === 1 ? "" : "s"}, held on file`, amount: r2(t.rent * t.prepaid_months), due_date: t.move_in_date });
  }
  return lines;
}

export const moveInTotal = (t: Terms) => r2(moveInCharges(t).reduce((a, l) => a + l.amount, 0));

/** Recurring rent begins the 1st of the month after move-in (the move-in month is covered by the one-time lines above). */
export const recurringStart = (moveIn: string) => (Number(moveIn.split("-")[2]) >= 16 ? firstOfNextMonth(firstOfNextMonth(moveIn)) : firstOfNextMonth(moveIn));
