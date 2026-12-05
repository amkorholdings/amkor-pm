import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Flash } from "@/components/ui";
import { OwnerForm } from "@/components/owner-form";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
export default async function Owners({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const [{ data: owners }, { data: uo }] = await Promise.all([
    sb.from("owners").select("*").order("name"),
    sb.from("unit_owners").select("owner_id, percent").is("end_date", null),
  ]);
  const agg = new Map<string, { n: number; pct: number }>();
  for (const r of (uo ?? []) as any[]) {
    const a = agg.get(r.owner_id) ?? { n: 0, pct: 0 };
    a.n += 1; a.pct += Number(r.percent); agg.set(r.owner_id, a);
  }
  const label: Record<string, string> = { none: "None", stripe_connect: "Stripe Connect", check: "Check", manual_ach: "Manual ACH", individual: "Individual", llc: "LLC", trust: "Trust", other: "Other" };

  return (
    <div className="space-y-6">
      <h1 className="h1">Owners</h1>
      <Flash error={sp.error} message={sp.message} />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Name</th><th>Type</th><th>Email</th><th>Phone</th><th>Payout</th><th className="text-right">Units owned</th><th>Active</th></tr></thead>
          <tbody>
            {((owners ?? []) as any[]).map((o) => {
              const a = agg.get(o.id);
              return (
                <tr key={o.id} className={o.active === false ? "opacity-60" : ""}>
                  <td><Link className="link" href={`/owners/${o.id}`}>{o.name}</Link></td>
                  <td>{label[o.entity_type] ?? o.entity_type}</td>
                  <td>{o.email ?? "—"}</td>
                  <td>{o.phone ?? "—"}</td>
                  <td>{label[o.payout_method] ?? o.payout_method}</td>
                  <td className="text-right">{a ? `${a.n} (${Math.round(a.pct * 1000) / 1000}% total)` : "0"}</td>
                  <td>{o.active === false ? "No" : "Yes"}</td>
                </tr>
              );
            })}
            {(owners ?? []).length === 0 && <tr><td colSpan={7} className="text-slate-500">No owners yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="card space-y-3">
        <div className="h2">New owner</div>
        <OwnerForm />
        <p className="text-xs text-slate-500">Payouts go through Stripe Connect; bank account numbers are never stored here.</p>
      </div>
    </div>
  );
}
