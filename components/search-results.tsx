import Link from "next/link";
import { date, fullName, money } from "@/lib/format";
import type { SearchResults } from "@/lib/search";

type Person = { id: string; first_name: string; last_name: string };
const People = ({ list }: { list: Person[] }) =>
  list.length ? <>{list.map((t, i) => <span key={t.id}>{i > 0 && ", "}<Link className="link" href={`/tenants/${t.id}`}>{fullName(t)}</Link></span>)}</> : <span className="text-slate-400">—</span>;
const Home = ({ leaseId, property, unit }: { leaseId: string | null; property: string; unit: string }) =>
  leaseId ? <Link className="link" href={`/leases/${leaseId}`}>{property} #{unit}</Link> : <span>{property} #{unit}</span>;

export function TransactionTable({ r }: { r: SearchResults }) {
  if (!r.transactions.length) return <p className="text-sm text-slate-500">No charges, payments or credits {r.amount != null ? `of ${money(r.amount)}` : `with reference “${r.q}”`}.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead><tr><th>Date</th><th>Type</th><th>Tenant</th><th>Unit</th><th>Details</th><th className="text-right">Amount</th></tr></thead>
        <tbody>
          {r.transactions.map((t) => (
            <tr key={`${t.kind}-${t.id}`} className={t.void ? "text-slate-400 line-through" : ""}>
              <td>{date(t.date)}</td><td>{t.kind}</td><td><People list={t.tenants} /></td>
              <td>{t.unit ? <Home leaseId={t.leaseId} property={t.property} unit={t.unit} /> : "—"}</td>
              <td className="text-sm">{t.what}</td><td className="text-right">{money(t.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SearchResultsView({ r }: { r: SearchResults }) {
  const none = !r.units.length && !r.tenants.length && !r.transactions.length;
  if (none) return <p className="text-sm text-slate-500">Nothing found for “{r.q}”. Try part of a name, a unit number, or an amount like 975.</p>;
  return (
    <div className="space-y-6">
      {r.units.length > 0 && (
        <div className="card space-y-2">
          <div className="h2">Units ({r.units.length})</div>
          <table className="table">
            <thead><tr><th>Unit</th><th>Tenant</th><th>Lease</th></tr></thead>
            <tbody>
              {r.units.map((u) => (
                <tr key={u.unitId}>
                  <td><Link className="link" href={`/units/${u.unitId}`}>{u.property} #{u.unit}</Link></td>
                  <td><People list={u.tenants} />{u.leaseStatus === "ended" && u.tenants.length > 0 && <span className="ml-1 text-xs text-slate-500">(past)</span>}</td>
                  <td>{u.leaseId ? <Link className="link" href={`/leases/${u.leaseId}`}>{u.leaseStatus}</Link> : <span className="text-slate-400">vacant</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.tenants.length > 0 && (
        <div className="card space-y-2">
          <div className="h2">Tenants ({r.tenants.length})</div>
          <table className="table">
            <thead><tr><th>Name</th><th>Unit</th><th>Phone</th><th>Email</th></tr></thead>
            <tbody>
              {r.tenants.map(({ tenant: t, homes }) => (
                <tr key={t.id}>
                  <td><Link className="link" href={`/tenants/${t.id}`}>{fullName(t)}</Link></td>
                  <td>{homes.length ? homes.slice(0, 2).map((h, i) => <span key={h.leaseId}>{i > 0 && ", "}<Home {...h} />{h.status === "ended" && <span className="text-xs text-slate-500"> (past)</span>}</span>) : <span className="text-slate-400">—</span>}</td>
                  <td>{t.phone}</td><td>{t.email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(r.transactions.length > 0 || r.amount != null) && (
        <div className="card space-y-2">
          <div className="h2">Transactions ({r.transactions.length})</div>
          <TransactionTable r={r} />
        </div>
      )}
    </div>
  );
}
