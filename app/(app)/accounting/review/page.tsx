import { revalidatePath } from "next/cache";
import { requireStaff } from "@/lib/auth";
import { postBankTransaction } from "@/lib/bank-posting";
import { AccountingTabs } from "../tabs";

export const dynamic = "force-dynamic";
const KIND: Record<string, string> = { categorize: "Categorize", receipt: "Receipt", new_category: "New category", question: "Question", fyi: "FYI" };

/**
 * Brook's questions, one list. Approve takes her suggestion; change the category or unit first to edit it.
 * "Always do this" saves a vendor rule so the same question never comes back.
 */
export default async function Review() {
  const { sb } = await requireStaff();
  const [{ data: items }, { data: accounts }, { data: units }] = await Promise.all([
    sb.from("attention_items")
      .select("id, kind, headline, detail, recommended_gl_account_id, recommended_unit_id, recommended_vendor_name, bank_transaction_id, receipt_id, created_at")
      .not("kind", "is", null).eq("status", "open").order("created_at"),
    sb.from("gl_accounts").select("id, code, name").eq("is_active", true).order("code"),
    sb.from("units").select("id, unit_number, properties(name)").order("unit_number"),
  ]);
  const unitLabel = (u: { unit_number: string; properties: unknown }) => `${(u.properties as { name: string } | null)?.name ?? ""} · ${u.unit_number}`;

  async function decide(f: FormData) {
    "use server";
    const { sb, user } = await requireStaff();
    const id = String(f.get("id"));
    const action = String(f.get("action")); // approve | deny | answer
    const gl = String(f.get("gl_account_id") || "") || null;
    const unit = String(f.get("unit_id") || "") || null;
    const reply = String(f.get("reply") || "") || null;
    const makeRule = f.get("make_rule") === "on";
    const { data: it } = await sb.from("attention_items")
      .select("bank_transaction_id, receipt_id, recommended_gl_account_id, recommended_unit_id, recommended_vendor_name").eq("id", id).single();
    if (!it) return;
    const account = gl ?? it.recommended_gl_account_id;
    const unitId = unit ?? it.recommended_unit_id;
    let decision = action === "deny" ? "denied" : action === "answer" ? "answered" : (gl && gl !== it.recommended_gl_account_id) || (unit && unit !== it.recommended_unit_id) ? "edited" : "approved";
    let note = reply;

    if (action === "approve" && it.bank_transaction_id && account) {
      let property_id: string | null = null;
      if (unitId) property_id = (await sb.from("units").select("property_id").eq("id", unitId).single()).data?.property_id ?? null;
      try {
        await postBankTransaction(sb, { bank_transaction_id: it.bank_transaction_id, gl_account_id: account, unit_id: unitId, property_id, receipt_id: it.receipt_id, posted_by: user.email ?? "manager" });
      } catch (e) { decision = ""; note = `Couldn't post: ${(e as Error).message}`; }
    }
    if (action === "approve" && makeRule && it.recommended_vendor_name && account) {
      const name = it.recommended_vendor_name;
      const { data: v } = await sb.from("vendors").select("id, match_patterns").ilike("name", name).limit(1).maybeSingle();
      const pattern = name.toUpperCase();
      if (v) await sb.from("vendors").update({ default_gl_account_id: account, match_patterns: Array.from(new Set([...(v.match_patterns ?? []), pattern])) }).eq("id", v.id);
      else await sb.from("vendors").insert({ name, default_gl_account_id: account, match_patterns: [pattern], is_1099: false, source: "staff" });
    }
    await sb.from("attention_items").update(decision
      ? { status: "done", decision, decided_gl_account_id: account, make_rule: makeRule, resolution: note, resolved_at: new Date().toISOString(), resolved_by: user.id }
      : { detail: note }).eq("id", id);
    revalidatePath("/accounting/review");
  }

  return (
    <div className="space-y-6">
      <h1 className="h1">Accounting</h1>
      <AccountingTabs current="/accounting/review" />
      <p className="text-sm text-slate-600">
        Brook asks here instead of texting, and the daily digest tells you how many are waiting. Tick &quot;Always do this&quot; and she won&apos;t ask
        about that vendor again.
      </p>
      {(items ?? []).length === 0 && <div className="card text-sm text-slate-600">All caught up.</div>}
      {(items ?? []).map((i) => (
        <form key={i.id} action={decide} className="card space-y-2">
          <input type="hidden" name="id" value={i.id} />
          <div><span className="badge bg-slate-100 text-slate-700">{KIND[i.kind ?? ""] ?? i.kind}</span> <span className="font-medium">{i.headline}</span></div>
          {i.detail && <p className="text-sm text-slate-600">{i.detail}</p>}
          {i.kind !== "question" && i.kind !== "fyi" && (
            <div className="flex flex-wrap items-center gap-2">
              <select name="gl_account_id" defaultValue={i.recommended_gl_account_id ?? ""} className="input max-w-xs">
                <option value="">Category…</option>
                {(accounts ?? []).map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
              </select>
              <select name="unit_id" defaultValue={i.recommended_unit_id ?? ""} className="input max-w-xs">
                <option value="">No unit / whole company</option>
                {(units ?? []).map((u) => <option key={u.id} value={u.id}>{unitLabel(u)}</option>)}
              </select>
              {i.recommended_vendor_name && (
                <label className="flex items-center gap-1 text-sm"><input type="checkbox" name="make_rule" /> Always do this for {i.recommended_vendor_name}</label>
              )}
            </div>
          )}
          <input name="reply" placeholder="Reply or note for Brook (optional)" className="input" />
          <div className="flex gap-2">
            {i.kind === "question" || i.kind === "fyi"
              ? <button name="action" value="answer" className="btn">{i.kind === "fyi" ? "Got it" : "Send answer"}</button>
              : <><button name="action" value="approve" className="btn">Approve</button><button name="action" value="deny" className="btn-ghost">Deny</button></>}
          </div>
        </form>
      ))}
    </div>
  );
}
