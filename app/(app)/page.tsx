import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { money, date, today } from "@/lib/format";
import { Stat } from "@/components/ui";
import { EvictionsCalendar, type CalEvent } from "@/components/calendar-widget";

type Row = {
  unit_id: string; unit_status: string; property_name: string; unit_number: string; lease_id: string | null;
  rent_amount: number | null; market_rent: number | null; balance: number | null; past_due: number | null;
  tenant_names: string | null; oldest_unpaid_due: string | null;
};

export default async function Dashboard() {
  const { sb } = await requireStaff();
  const { data } = await sb.from("rent_roll").select("*");
  const { count: attention } = await sb.from("attention_items").select("id", { count: "exact", head: true }).eq("status", "open");
  const nowIso = new Date(Date.now() - 6 * 3600e3).toISOString(), in30 = new Date(Date.now() + 30 * 864e5).toISOString();
  const [{ data: calEvents }, { data: calSettings }] = await Promise.all([
    sb.from("calendar_events").select("id, title, starts_at, ends_at, all_day, location, html_link").gte("starts_at", nowIso).lte("starts_at", in30).order("starts_at").limit(40),
    sb.from("settings").select("evictions_calendar_id").eq("id", 1).single(),
  ]);
  const t0 = today();
  const weekEnd = new Date(new Date(t0 + "T12:00:00").getTime() + 7 * 864e5).toISOString().slice(0, 10);
  const [{ count: maint }, { count: tasksDue }, { count: renewals }] = await Promise.all([
    sb.from("maintenance_requests").select("id", { count: "exact", head: true }).in("status", ["new", "assigned", "in_progress", "waiting_parts"]),
    sb.from("tasks").select("id", { count: "exact", head: true }).eq("status", "open").lte("due_date", weekEnd),
    sb.from("leases").select("id", { count: "exact", head: true }).eq("renewal_flag", "renew_needed"),
  ]);
  const rows = (data ?? []) as Row[];
  const units = rows.length;
  const occupied = rows.filter((r) => r.lease_id).length;
  const vacant = rows.filter((r) => !r.lease_id && r.unit_status === "vacant");
  const rehab = rows.filter((r) => r.unit_status === "rehab").length;
  const scheduled = rows.reduce((s, r) => s + Number(r.rent_amount ?? 0), 0);
  const pastDue = rows.filter((r) => Number(r.past_due) > 0).sort((a, b) => Number(b.past_due) - Number(a.past_due));
  const totalPastDue = pastDue.reduce((s, r) => s + Number(r.past_due), 0);

  return (
    <div className="space-y-6">
      <h1 className="h1">Dashboard</h1>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Occupancy" value={units ? `${Math.round((occupied / units) * 100)}%` : "—"} sub={`${occupied} of ${units} units`} />
        <Stat label="Monthly rent scheduled" value={money(scheduled)} />
        <Stat label="Past due" value={money(totalPastDue)} sub={`${pastDue.length} leases`} />
        <Stat label="Vacant / rehab" value={`${vacant.length} / ${rehab}`} />
        <Link href="/maintenance"><Stat label="Open maintenance" value={maint ?? 0} sub="requests not yet done" /></Link>
        <Link href="/tasks"><Stat label="Tasks due this week" value={tasksDue ?? 0} sub="including overdue" /></Link>
        <Link href="/leases?renewal=1"><Stat label="Renewals needed" value={renewals ?? 0} sub="voucher leases past term" /></Link>
      </div>
      {!!attention && <Link href="/communications" className="block rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{attention} item{attention === 1 ? "" : "s"} need{attention === 1 ? "s" : ""} a manager&apos;s attention → Communications</Link>}
      <EvictionsCalendar events={(calEvents ?? []) as CalEvent[]} calendarId={calSettings?.evictions_calendar_id} compact />
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card overflow-x-auto">
          <div className="h2">Outstanding balances</div>
          <table className="table">
            <thead><tr><th>Tenant</th><th>Unit</th><th>Since</th><th className="text-right">Past due</th></tr></thead>
            <tbody>
              {pastDue.slice(0, 10).map((r) => (
                <tr key={r.unit_id}>
                  <td><Link className="link" href={`/leases/${r.lease_id}`}>{r.tenant_names}</Link></td>
                  <td>{r.property_name} #{r.unit_number}</td>
                  <td>{date(r.oldest_unpaid_due)}</td>
                  <td className="text-right font-medium text-red-700">{money(r.past_due)}</td>
                </tr>
              ))}
              {pastDue.length === 0 && <tr><td colSpan={4} className="text-slate-500">Nobody is past due.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="card overflow-x-auto">
          <div className="h2">Vacant units</div>
          <table className="table">
            <thead><tr><th>Unit</th><th className="text-right">Market rent</th></tr></thead>
            <tbody>
              {vacant.map((r) => (
                <tr key={r.unit_id}>
                  <td><Link className="link" href={`/units/${r.unit_id}`}>{r.property_name} #{r.unit_number}</Link></td>
                  <td className="text-right">{r.market_rent ? money(r.market_rent) : "—"}</td>
                </tr>
              ))}
              {vacant.length === 0 && <tr><td colSpan={2} className="text-slate-500">No vacant units.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
