// Credit card surcharge: credit only, capped at the lower of the setting and the card cost.
import { surchargeCents } from "../lib/fees";
const f = (percent: number) => ({ percent, cost: { percent: 2.9, fixed: 0.3 } });
const credit = { type: "card", card: { funding: "credit" } };
const cases: [string, number, { type: string; card?: { funding: string } }, number, number][] = [
  ["credit capped at cost", 97500, credit, 3, 2858],
  ["credit below cost", 97500, credit, 2, 1950],
  ["large credit capped at cost", 500000, credit, 3, 14530],
  ["debit free", 97500, { type: "card", card: { funding: "debit" } }, 3, 0],
  ["prepaid free", 97500, { type: "card", card: { funding: "prepaid" } }, 3, 0],
  ["unknown free", 97500, { type: "card", card: { funding: "unknown" } }, 3, 0],
  ["bank free", 97500, { type: "us_bank_account" }, 3, 0],
  ["off by default", 97500, credit, 0, 0],
  ["over 3% is capped", 10000, credit, 9, 300],
];
let ok = true;
for (const [name, base, m, pct, want] of cases) {
  const got = surchargeCents(base, m, f(pct));
  if (got !== want) { ok = false; console.error(`FAIL ${name}: got ${got}, want ${want}`); }
}
// Never more than 3% or the card cost.
for (let base = 100; base <= 500000; base += 777) {
  const fee = surchargeCents(base, credit, f(3));
  if (fee > Math.round(base * 0.03) || fee > Math.round(base * 0.029 + 30)) { ok = false; console.error(`over cap at ${base}`); }
}
console.log(ok ? "FEE TESTS PASSED" : "FEE TESTS FAILED");
process.exit(ok ? 0 : 1);
