/** "$1,125", "1125", "1125.00" → 1125; anything else → null. */
export function asAmount(q: string): number | null {
  const m = q.trim().match(/^\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?$/);
  return m ? Number(`${m[1].replace(/,/g, "")}.${(m[2] ?? "0").padEnd(2, "0")}`) : null;
}
