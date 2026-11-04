import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { date, money } from "@/lib/format";
import { increaseConfig, increaseList, increaseRequest, type IncreaseAccount, type IncreaseAccountNumber } from "@/lib/increase";
import { syncRecentInbound } from "@/lib/increase-inbound";
import { parseName, suggestUnit, type UnitOption } from "@/lib/unit-match";
import { Flash } from "@/components/ui";

export const dynamic = "force-dynamic";
const unitLabel = (u: UnitOption) => `${u.property_name} · ${u.unit_number}`;
const STATUS: Record<string, string> = { posted: "Posted to lease", pending: "Settling", returned: "Returned", unlinked: "Needs a look", payout: "Not a tenant payment", error: "Needs a look" };
const isUnitNumber = (n: IncreaseAccountNumber) => parseName(n.name).kind !== null;

/** Linking numbers and blocking debits change where money goes, so only the manager can do them. */
async function requireManager() {
  const me = await requireStaff();
  if (me.profile?.role !== "manager") redirect("/bank-accounts?error=Only+the+manager+can+change+bank+account+links");
  return me;
}

type Sb = Awaited<ReturnType<typeof requireStaff>>["sb"];
async function loadUnits(sb: Sb): Promise<UnitOption[]> {
  const { data } = await sb.from("units").select("id, unit_number, properties(name, address_line1)").order("unit_number");
  return (data ?? []).map((u) => {
    const p = u.properties as unknown as { name: string; address_line1: string | null };
    return { id: u.id, unit_number: u.unit_number, property_name: p.name, property_address: p.address_line1 };
  });
}

/** Links each Increase account number (rent and deposit, two per unit) to its unit, and shows every incoming transfer. */
export default async function BankAccounts({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const { message, error } = await searchParams;
  const { sb } = await requireStaff();
  const cfg = await increaseConfig();
  let numbers: IncreaseAccountNumber[] = [];
  let accounts: IncreaseAccount[] = [];
  let loadError: string | null = cfg ? null : "Add the Increase API key on the Settings page first.";
  if (cfg) {
    try {
      [numbers, accounts] = await Promise.all([increaseList<IncreaseAccountNumber>(cfg, "/account_numbers", { "status.in": "active" }), increaseList<IncreaseAccount>(cfg, "/accounts")]);
    } catch (e) { loadError = (e as Error).message; }
  }
  numbers.sort((a, b) => parseName(a.name).address.localeCompare(parseName(b.name).address, undefined, { numeric: true }) || a.name.localeCompare(b.name));
  const units = await loadUnits(sb);
  const { data: linked } = await sb.from("unit_bank_numbers").select("increase_account_number_id, unit_id");
  const linkOf = new Map((linked ?? []).map((l) => [l.increase_account_number_id, l.unit_id]));
  const unitById = new Map(units.map((u) => [u.id, u]));
  const acctName = new Map(accounts.map((a) => [a.id, a.name]));
  const numName = new Map(numbers.map((n) => [n.id, n.name]));
  const { data: inbound } = await sb.from("increase_inbound").select("id, received_at, amount, description, status, error, account_number_id").order("received_at", { ascending: false }).limit(200);

  async function saveLinks(f: FormData) {
    "use server";
    const { sb, user } = await requireManager();
    const c = await increaseConfig();
    if (!c) redirect("/bank-accounts?error=Increase+isn't+connected");
    const all = await increaseList<IncreaseAccountNumber>(c, "/account_numbers", { "status.in": "active" });
    const byLabel = new Map((await loadUnits(sb)).map((u) => [unitLabel(u), u.id]));
    let saved = 0;
    const problems: string[] = [];
    for (const n of all) {
      const label = String(f.get(`link_${n.id}`) ?? "").trim();
      if (!label) continue;
      const unitId = byLabel.get(label);
      if (!unitId) { problems.push(`${n.name}: "${label}" isn't a unit`); continue; }
      const kind = parseName(n.name).kind ?? (n.account_id === c.trust ? "deposit" : "rent");
      // Replacing a unit's number of the same kind keeps one rent and one deposit number per unit.
      await sb.from("unit_bank_numbers").delete().eq("unit_id", unitId).eq("kind", kind).neq("increase_account_number_id", n.id);
      const { error } = await sb.from("unit_bank_numbers").upsert({
        increase_account_number_id: n.id, unit_id: unitId, kind, account_number: n.account_number, routing_number: n.routing_number, increase_account_id: n.account_id,
      });
      if (error) problems.push(`${n.name}: ${error.message}`); else saved++;
    }
    await audit(user.email ?? user.id, "bank.numbers.link", "unit_bank_numbers", null, { saved, problems: problems.length });
    await syncRecentInbound().catch(() => undefined); // transfers that came in before their number was linked post now
    revalidatePath("/bank-accounts");
    const q = new URLSearchParams({ message: `Saved ${saved} account numbers.` });
    if (problems.length) q.set("error", problems.slice(0, 8).join("; "));
    redirect(`/bank-accounts?${q}`);
  }

  async function blockDebits() {
    "use server";
    const { user } = await requireManager();
    const c = await increaseConfig();
    if (!c) redirect("/bank-accounts?error=Increase+isn't+connected");
    const all = (await increaseList<IncreaseAccountNumber>(c, "/account_numbers", { "status.in": "active" })).filter(isUnitNumber);
    let done = 0;
    const failed: string[] = [];
    for (const n of all) {
      if (n.inbound_ach?.debit_status === "blocked") continue;
      try { await increaseRequest(c, "PATCH", `/account_numbers/${n.id}`, { inbound_ach: { debit_status: "blocked" } }); done++; }
      catch (e) { failed.push(`${n.name}: ${(e as Error).message}`); }
    }
    await audit(user.email ?? user.id, "bank.numbers.block_debits", "unit_bank_numbers", null, { done, failed: failed.length });
    revalidatePath("/bank-accounts");
    const q = new URLSearchParams({ message: `Blocked debits on ${done} more account numbers.` });
    if (failed.length) q.set("error", failed.slice(0, 5).join("; "));
    redirect(`/bank-accounts?${q}`);
  }

  async function retry() {
    "use server";
    await requireStaff();
    await syncRecentInbound(30);
    revalidatePath("/bank-accounts");
  }

  let suggested = 0;
  const rows = numbers.map((n) => {
    const cur = linkOf.get(n.id);
    const sug = cur ? null : suggestUnit(n.name, units);
    if (sug) suggested++;
    const u = cur ? unitById.get(cur) : sug;
    return { n, value: u ? unitLabel(u) : "", linked: !!cur, suggested: !!sug };
  });
  const open = numbers.filter((n) => isUnitNumber(n) && n.inbound_ach?.debit_status !== "blocked");
  const problems = (inbound ?? []).filter((r) => r.status === "unlinked" || r.status === "error");

  return (
    <div className="space-y-6">
      <h1 className="h1">Bank accounts</h1>
      <Flash error={error ?? (loadError ? `Couldn't load Increase: ${loadError}` : undefined)} message={message} />

      {problems.length > 0 && (
        <div className="card space-y-2">
          <div className="h2">Needs a look ({problems.length})</div>
          <p className="text-sm text-slate-600">Money that arrived but couldn&apos;t be put on a lease. Fix the cause (link the number, or set up the lease), then press Retry.</p>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {problems.map((r) => (
              <li key={r.id}>{date(r.received_at)} · {money(r.amount)} to {numName.get(r.account_number_id ?? "") ?? "an unknown number"} · {r.description} · <span className="text-red-700">{r.error}</span></li>
            ))}
          </ul>
          <form action={retry}><button className="btn-ghost">Retry</button></form>
        </div>
      )}

      {open.length > 0 && (
        <div className="card space-y-2 border-red-300">
          <div className="h2">Block withdrawals on unit numbers ({open.length} open)</div>
          <p className="text-sm text-slate-600">
            Tenants see their unit&apos;s numbers, so anyone with them could set up an ACH debit to pull money out. Blocking debits stops that;
            payments in (Western Union, bank transfers, wires) still work. Leave debits allowed on the STRIPE PAYOUTS number.
          </p>
          <form action={blockDebits}><button className="btn">Block debits on all RENT and DEP numbers</button></form>
        </div>
      )}

      <div className="card space-y-3">
        <div className="h2">Account numbers</div>
        <p className="text-sm text-slate-600">
          Each unit has a rent number (Operating account) and a deposit number (Deposit Trust account). Money sent to a linked number posts to that
          unit&apos;s live lease by itself. {suggested > 0 && `${suggested} links below are suggestions from the account name; check them, then save.`}
        </p>
        <form action={saveLinks} className="space-y-3">
          <datalist id="units">{units.map((u) => <option key={u.id} value={unitLabel(u)} />)}</datalist>
          <table className="table">
            <thead><tr><th>Name in Increase</th><th>Account number</th><th>Account</th><th>Debits</th><th>Unit</th></tr></thead>
            <tbody>
              {rows.map(({ n, value, linked: isLinked, suggested: isSug }) => (
                <tr key={n.id}>
                  <td>{n.name}</td><td className="font-mono">{n.account_number}</td><td>{acctName.get(n.account_id) ?? n.account_id}</td>
                  <td className={n.inbound_ach?.debit_status === "blocked" ? "text-emerald-700" : isUnitNumber(n) ? "text-red-700" : ""}>{n.inbound_ach?.debit_status === "blocked" ? "Blocked" : "Allowed"}</td>
                  <td className={n.inbound_ach?.debit_status === "blocked" ? "text-emerald-700" : isUnitNumber(n) ? "text-red-700" : ""}>{n.inbound_ach?.debit_status === "blocked" ? "Blocked" : "Allowed"}</td>
                  <td>
                    <input name={`link_${n.id}`} list="units" defaultValue={value} placeholder="Pick a unit" className="input min-w-[16rem]" />
                    {isSug && <span className="ml-2 text-xs text-amber-700">suggested</span>}
                    {isLinked && <span className="ml-2 text-xs text-emerald-700">linked</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn" disabled={rows.length === 0}>Save links</button>
        </form>
      </div>

      <div className="card space-y-3">
        <div className="h2">Incoming transfers</div>
        <table className="table">
          <thead><tr><th>Date</th><th>To</th><th>From</th><th>Status</th><th className="text-right">Amount</th></tr></thead>
          <tbody>
            {(inbound ?? []).map((r) => (
              <tr key={r.id}>
                <td>{date(r.received_at)}</td><td>{numName.get(r.account_number_id ?? "") ?? "—"}</td><td>{r.description}</td>
                <td className={r.status === "unlinked" || r.status === "error" ? "text-red-700" : ""}>{STATUS[r.status] ?? r.status}</td>
                <td className="text-right">{money(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
