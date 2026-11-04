// Amount parsing for search: what counts as a dollar amount.
import { asAmount } from "../lib/search-amount";
const cases: [string, number | null][] = [["975", 975], ["$975", 975], ["$1,125.50", 1125.5], ["1125.5", 1125.5], ["124", 124], ["Jalasia", null], ["704-228", null], ["12.345", null], ["$ 50", 50]];
let ok = true;
for (const [q, want] of cases) { const got = asAmount(q); if (got !== want) { ok = false; console.error(`FAIL ${q}: ${got} != ${want}`); } }
console.log(ok ? "SEARCH TESTS PASSED" : "SEARCH TESTS FAILED"); process.exit(ok ? 0 : 1);
