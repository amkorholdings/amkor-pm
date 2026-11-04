const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export const money = (n: number | string | null | undefined) => usd.format(Number(n ?? 0));
/** Whole dollars when there are no cents (listing pages): $975 instead of $975.00 */
export const price = (n: number | string | null | undefined) => { const v = Number(n ?? 0); return Number.isInteger(v) ? usd.format(v).replace(/\.00$/, "") : usd.format(v); };
export const date = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? d + "T12:00:00" : d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—";
export const fullName = (t: { first_name: string; last_name: string }) => `${t.first_name} ${t.last_name}`.trim();
export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
