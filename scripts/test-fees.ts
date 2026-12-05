// Checks the fee math against the examples documented for the amkorholdings.com pay page.
import { feeCents } from "../lib/fees";
const cases: [number, "card" | "ach", number][] = [
  [100000, "ach", 650], [100000, "card", 3018], [25000, "ach", 353], [10000, "card", 330], [100, "ach", 249],
];
let ok = true;
for (const [base, m, want] of cases) {
  const got = feeCents(base, m);
  if (got !== want) { ok = false; console.error(`FAIL ${m} $${base / 100}: got ${got}, want ${want}`); }
}
// The fee must cover Stripe's charge on the total, for a range of amounts
for (let base = 100; base <= 500000; base += 777) {
  const total = base + feeCents(base, "card");
  const stripeFee = Math.round(total * 0.029) + 30;
  if (total - stripeFee < base) { ok = false; console.error(`card short at ${base}`); }
  const t2 = base + feeCents(base, "ach");
  const achFee = Math.min(Math.round(t2 * 0.008), 500) + 150;
  if (t2 - achFee < base && feeCents(base, "ach") < 650) { ok = false; console.error(`ach short at ${base}`); }
}
console.log(ok ? "FEE TESTS PASSED" : "FEE TESTS FAILED");
process.exit(ok ? 0 : 1);
