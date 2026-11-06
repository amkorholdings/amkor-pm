import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { searchAll } from "@/lib/search";
import { TransactionTable } from "@/components/search-results";
import { date, money } from "@/lib/format";
import { postBankTransaction } from "@/lib/bank-posting";
import { AccountingTabs } from "./tabs";

export const dynamic = "force-dynamic";

/** Bank and Capital One activity waiting to be posted. Brook posts what she's sure of; the rest waits here. */
export default async function Accounting({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q = "" } = await searchParams;
  const { sb } = await requireStaff();
  const r = q.trim() ? await searchAll(sb, q, { only: "transactions" }) : null;
  const [{ data: txs }, { data: accounts }, { data: properties }, { count: unmatched }] = await Promise.all([
    sb.from("bank_transactions")
      .select("id, posted_date, amount, description, merchant_name, status, suggestion_reason, suggested_gl_account_id, bank_accounts(name)")
      .in("status", ["new", "suggested"]).order("posted_date", { ascending: false }).limit(100),
    sb.from("gl_accounts").select("id, code, name").eq("is_active", true).order("code"),
    sb.from("properties").select("id, name").order("name"),
    sb.from("receipts").select("id", { count: "exact", head: true }).eq("status", "unmatched"),
  ]);

  async function post(f: FormData) {
    "use server";
    const { sb, user } = await requireStaff();
    const id = String(f.get("id"));
    if (f.get("action") === "exclude") {
      await sb.from("bank_transactions").update({ status: "excluded" }).eq("id", id).is("journal_entry_id", null);
    } else {
      await postBankTransaction(sb, {
        bank_transaction_id: id,
        gl_account_id: String(f.get("gl_account_id") || "") || undefined,
        property_id: String(f.get("property_id") || "") || null,
        posted_by: user.email ?? "staff",
      });
    }
    revalidatePath("/accounting");
  }

  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
      <AccountingTabs current="/accounting" />
      <div className="card space-y-3">
        <div className="h2">Find a transaction</div>
        <form className="flex gap-2">
          <input name="q" defaultValue={q} placeholder="Amount (975 or $1,125.50) or check / reference number" className="input max-w-md" />
          <button className="btn">Search</button>
        </form>
        {r && <TransactionTable r={r} />}
      </div>
      <div className="card space-y-3">
        <div className="h2">Waiting to be posted ({txs?.length ?? 0})</div>
        <p className="text-sm text-slate-600">
          Brook posts transactions she&apos;s sure of and asks you about the rest under Brook&apos;s questions. You can also post any of these
          yourself. Receipts not yet matched to a charge: {unmatched ?? 0}.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-slate-500"><th className="py-2">Date</th><th>Account</th><th>Description</th><th className="text-right">Amount</th><th>Category / property</th></tr></thead>
            <tbody>
              {(txs ?? []).map((t) => (
                <tr key={t.id} className="border-t border-slate-100 align-top">
                  <td className="py-2 whitespace-nowrap">{date(t.posted_date)}</td>
                  <td>{(t.bank_accounts as unknown as { name: string } | null)?.name}</td>
                  <td>{t.merchant_name || t.description}<div className="text-xs text-slate-500">{t.suggestion_reason}</div></td>
                  <td className={`text-right whitespace-nowrap ${Number(t.amount) < 0 ? "text-red-700" : ""}`}>{money(t.amount)}</td>
                  <td>
                    <form action={post} className="flex flex-wrap gap-1">
                      <input type="hidden" name="id" value={t.id} />
                      <select name="gl_account_id" defaultValue={t.suggested_gl_account_id ?? ""} className="input max-w-[14rem]">
                        <option value="">Category…</option>
                        {(accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                      </select>
                      <select name="property_id" defaultValue="" className="input max-w-[12rem]">
                        <option value="">No property</option>
                        {(properties ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                      </select>
                      <button name="action" value="post" className="btn">Post</button>
                      <button name="action" value="exclude" className="btn-ghost">Not business</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(txs ?? []).length === 0 && <p className="text-sm text-slate-500">Nothing waiting. Connect your bank and Capital One under Connections.</p>}
        </div>
      </div>
    </div>
  );
}
