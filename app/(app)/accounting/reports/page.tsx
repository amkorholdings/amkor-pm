import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { money } from "@/lib/format";
import { REPORTS, runReport, type ReportName } from "@/lib/reports";
import { AccountingTabs } from "../tabs";

export const dynamic = "force-dynamic";
const MONEY_COL = /amount|total|balance|debit|credit|held|paid/;

/** Year-end package: Schedule E by property, P&L, trial balance, 1099-NEC, deposits, GL detail. */
export default async function Reports({ searchParams }: { searchParams: Promise<{ year?: string; owner_id?: string; report?: string }> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const year = Number(sp.year ?? new Date().getFullYear());
  const owner = sp.owner_id || "";
  const report = (sp.report && sp.report in REPORTS ? sp.report : "schedule-e") as ReportName;
  const [{ data: owners }, { data: filed }] = await Promise.all([
    sb.from("owners").select("id, name").order("name"),
    sb.from("filed_tax_years").select("owner_id, filed_on").eq("tax_year", year),
  ]);
  let rows: Record<string, unknown>[] = [];
  let error = "";
  try { rows = await runReport(sb, report, owner || null, year); } catch (e) { error = (e as Error).message; }
  const cols = rows[0] ? Object.keys(rows[0]).filter((c) => c !== "owner_id") : [];
  const qs = (r: string) => `?${new URLSearchParams({ year: String(year), ...(owner ? { owner_id: owner } : {}), format: "csv" })}`.replace("?", `?report=${r}&`);

  async function markFiled(f: FormData) {
    "use server";
    const { sb, user, profile } = await requireStaff();
    if (profile?.role !== "manager") return;
    const y = Number(f.get("year"));
    const ids = String(f.get("owner_id") || "") ? [String(f.get("owner_id"))] : ((await sb.from("owners").select("id")).data ?? []).map((o) => o.id);
    await sb.from("filed_tax_years").upsert(ids.map((id) => ({ owner_id: id, tax_year: y, filed_by: user.email })));
    revalidatePath("/accounting/reports");
  }

  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
      <AccountingTabs current="/accounting/reports" />
      <form className="flex flex-wrap gap-2">
        <select name="owner_id" defaultValue={owner} className="input max-w-xs">
          <option value="">All owners (land trusts)</option>
          {(owners ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
        </select>
        <input name="year" type="number" defaultValue={year} className="input max-w-[7rem]" />
        <select name="report" defaultValue={report} className="input max-w-xs">
          {Object.entries(REPORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn">Run</button>
      </form>
      <div className="card space-y-2 text-sm">
        <div className="font-medium">CPA package for {year}</div>
        <div className="flex flex-wrap gap-3">
          {Object.keys(REPORTS).map((r) => <a key={r} className="text-emerald-700 underline" href={`/api/v1/reports/${r}${qs(r).replace(/\?report=[^&]+&/, "?")}`}>{r}.csv</a>)}
        </div>
        <form action={markFiled}>
          <input type="hidden" name="year" value={year} />
          <input type="hidden" name="owner_id" value={owner} />
          {(filed ?? []).length > 0
            ? <span className="text-slate-500">{year} is marked filed and locked for {(filed ?? []).length} owner(s).</span>
            : <button className="btn-ghost text-red-700">Mark {year} as filed (locks the year — Brook does this when the signed return arrives)</button>}
        </form>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      <div className="card overflow-x-auto">
        <div className="h2 mb-2">{REPORTS[report]} — {year}</div>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500">{cols.map((c) => <th key={c} className="py-1 pr-3">{c.replaceAll("_", " ")}</th>)}</tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-slate-100">
                {cols.map((c) => <td key={c} className={`py-1 pr-3 ${MONEY_COL.test(c) ? "text-right" : ""}`}>{MONEY_COL.test(c) && r[c] !== null && typeof r[c] !== "boolean" ? money(r[c] as number) : String(r[c] ?? "")}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 && !error && <p className="text-sm text-slate-500">Nothing posted for this selection yet.</p>}
      </div>
    </div>
  );
}
