import { requireTenant } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { fromCents } from "@/lib/fees";
import { PortalHome, type PortalLease } from "@/components/portal/home";

export default async function Portal({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const { message, error } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const { data: tenant } = await sb.from("tenants").select("first_name").eq("id", tenantId).single();
  const { data: lts } = await sb.from("lease_tenants")
    .select("leases(id, status, rent_amount, rent_due_day, rent_frequency, units(unit_number, properties(name, address_line1, city, state)))")
    .eq("tenant_id", tenantId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = (lts ?? []).map((x: any) => x.leases).filter(Boolean)
    .sort((a, b) => (a.status === "ended" ? 1 : 0) - (b.status === "ended" ? 1 : 0));
  const ids = rows.map((l) => l.id);
  const [{ data: bals }, { data: pending }, { data: ledger }] = ids.length
    ? await Promise.all([
        sb.from("lease_balances").select("*").in("lease_id", ids),
        sb.from("portal_checkouts").select("lease_id, base_cents, created_at").in("lease_id", ids).eq("status", "processing"),
        sb.from("ledger").select("id, kind, lease_id, entry_date, description, debit, credit").in("lease_id", ids)
          .order("entry_date", { ascending: false }).order("created_at", { ascending: false }).limit(60),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }];
  const balance = new Map((bals ?? []).map((b) => [b.lease_id, b]));

  const leases: PortalLease[] = rows.map((l) => {
    const b = balance.get(l.id);
    const p = l.units.properties;
    return {
      id: l.id, status: l.status, rent_amount: l.rent_amount, rent_due_day: l.rent_due_day, rent_frequency: l.rent_frequency,
      property: p.name, unit: l.units.unit_number,
      address: [p.address_line1, `${p.city}, ${p.state}`].filter(Boolean).join(", "),
      balance: Number(b?.balance ?? 0), past_due: Number(b?.past_due ?? 0),
      oldest_unpaid_due: b?.oldest_unpaid_due ?? null, last_payment_date: b?.last_payment_date ?? null,
      processing: (pending ?? []).filter((x) => x.lease_id === l.id).map((x) => ({ amount: String(fromCents(x.base_cents)), started: x.created_at })),
      recent: (ledger ?? []).filter((e) => e.lease_id === l.id).slice(0, 5).map((e) => ({ id: e.kind + e.id, entry_date: e.entry_date, description: e.description, debit: e.debit, credit: e.credit })),
    };
  });

  return (
    <>
      <Flash message={message} error={error} />
      <PortalHome firstName={tenant?.first_name ?? ""} leases={leases} />
    </>
  );
}
