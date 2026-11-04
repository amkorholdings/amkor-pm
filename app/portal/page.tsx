import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { fromCents } from "@/lib/fees";
import { Badge, Flash, Stat } from "@/components/ui";

export default async function Portal({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const { message, error } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const { data: tenant } = await sb.from("tenants").select("first_name, last_name, email, phone").eq("id", tenantId).single();
  const { data: lts } = await sb.from("lease_tenants")
    .select("leases(id, status, start_date, end_date, rent_amount, rent_due_day, rent_frequency, units(id, unit_number, properties(name, address_line1, city, state)))")
    .eq("tenant_id", tenantId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leases = (lts ?? []).map((x: any) => x.leases).filter(Boolean)
    .sort((a, b) => (a.status === "ended" ? 1 : 0) - (b.status === "ended" ? 1 : 0));
  const ids = leases.map((l) => l.id);
  const [{ data: bals }, { data: pending }] = ids.length
    ? await Promise.all([
        sb.from("lease_balances").select("*").in("lease_id", ids),
        sb.from("portal_checkouts").select("lease_id, base_cents, fee_cents, method, created_at").in("lease_id", ids).eq("status", "processing"),
      ])
    : [{ data: [] }, { data: [] }];
  const balance = new Map((bals ?? []).map((b) => [b.lease_id, b]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">Hi {tenant?.first_name}</h1>
        <div className="text-sm text-slate-500">{[tenant?.phone, tenant?.email].filter(Boolean).join(" · ")}</div>
      </div>
      <Flash message={message} error={error} />
      {leases.length === 0 && <div className="card text-sm text-slate-600">No lease is linked to your account yet. Contact your property manager.</div>}
      {leases.map((l) => {
        const b = balance.get(l.id);
        const p = (pending ?? []).filter((x) => x.lease_id === l.id);
        const owes = Number(b?.balance ?? 0);
        return (
          <div key={l.id} className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-lg font-semibold">{l.units.properties.name} #{l.units.unit_number} <Badge value={l.status} /></div>
                <div className="text-sm text-slate-500">
                  {l.units.properties.address_line1 ? `${l.units.properties.address_line1}, ` : ""}{l.units.properties.city}, {l.units.properties.state}
                  {" · "}Rent {money(l.rent_amount)}{l.rent_frequency === "yearly" ? " a year," : l.rent_frequency === "quarterly" ? " a quarter," : ""} due on the {l.rent_due_day}{l.rent_due_day === 1 ? "st" : "th"}
                </div>
              </div>
              {l.status !== "ended" && (
                <Link href={`/portal/pay?lease=${l.id}`} className="btn">Make a payment</Link>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label="Balance due" value={<span className={owes > 0 ? "text-red-700" : owes < 0 ? "text-emerald-700" : ""}>{owes < 0 ? `${money(-owes)} credit` : money(owes)}</span>} />
              <Stat label="Past due" value={money(b?.past_due)} sub={b?.oldest_unpaid_due ? `since ${date(b.oldest_unpaid_due)}` : undefined} />
              <Stat label="Last payment" value={date(b?.last_payment_date)} />
            </div>
            {p.length > 0 && (
              <div className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
                {p.map((x, i) => (
                  <div key={i}>Bank payment of ${fromCents(x.base_cents)} started {date(x.created_at)} is processing (bank payments take 3–5 business days to clear). It will show on your ledger once it clears.</div>
                ))}
              </div>
            )}
            <Link href={`/portal/ledger?lease=${l.id}`} className="link text-sm">View full ledger →</Link>
          </div>
        );
      })}
      <div className="text-center text-xs text-slate-400">Questions about your account? Call or text the office.</div>
    </div>
  );
}
