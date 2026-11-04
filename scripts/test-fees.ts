// Tenant-paid fees: credit surcharge capped; bank grossed up to cover Stripe; debit flat; Oregon exempt from bank/debit.
import { DEFAULT_FEES, tenantFeeCents, type FeeSettings } from "../lib/fees";
const f = (o: Partial<FeeSettings> = {}): FeeSettings => ({ ...DEFAULT_FEES, ...o });
const credit = { type: "card", card: { funding: "credit" } };
const debit = { type: "card", card: { funding: "debit" } };
const bank = { type: "us_bank_account" };
const cases: [string, number, { type: string; card?: { funding: string } }, FeeSettings, string | null, number][] = [
  ["credit capped at cost", 97500, credit, f({ percent: 3 }), "NC", 2858],
  ["credit below cost", 97500, credit, f({ percent: 2 }), "NC", 1950],
  ["credit allowed in OR", 97500, credit, f({ percent: 2 }), "OR", 1950],
  ["over 3% is capped", 10000, credit, f({ percent: 9 }), "NC", 300],
  ["credit off by default", 97500, credit, f(), "NC", 0],
  ["bank capped at $5", 97500, bank, f(), "NC", 500],
  ["small bank grossed up", 40000, bank, f(), "NC", 323], // 0.8% of 403.23 = 3.23
  ["bank in OR free", 97500, bank, f(), "OR", 0],
  ["bank flat added", 97500, bank, f({ bank: { percent: 0.8, fixed: 1.5, cap: 5 } }), "NC", 650],
  ["bank no cap", 97500, bank, f({ bank: { percent: 1, fixed: 0, cap: null } }), "NC", 985],
  ["debit free by default", 97500, debit, f(), "NC", 0],
  ["debit flat", 97500, debit, f({ debitFixed: 2.5 }), "NC", 250],
  ["debit in OR free", 97500, debit, f({ debitFixed: 2.5 }), "OR", 0],
  ["unknown card free", 97500, { type: "card", card: { funding: "unknown" } }, f({ percent: 3, debitFixed: 2 }), "NC", 0],
];
let ok = true;
for (const [name, base, m, s, st, want] of cases) {
  const got = tenantFeeCents(base, m, s, st);
  if (got !== want) { ok = false; console.error(`FAIL ${name}: got ${got}, want ${want}`); }
}
// The bank fee always covers Stripe's 0.8% (max $5) of the total charged.
for (let base = 100; base <= 500000; base += 777) {
  const fee = tenantFeeCents(base, bank, f(), "NC");
  if (fee < Math.min(Math.round((base + fee) * 0.008), 500)) { ok = false; console.error(`bank fee short at ${base}`); }
  const c = tenantFeeCents(base, credit, f({ percent: 3 }), "NC");
  if (c > Math.round(base * 0.03) || c > Math.round(base * 0.029 + 30)) { ok = false; console.error(`credit over cap at ${base}`); }
}
console.log(ok ? "FEE TESTS PASSED" : "FEE TESTS FAILED");
process.exit(ok ? 0 : 1);
