import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { today } from "@/lib/format";

export const dynamic = "force-dynamic";
type Ev = { text: string; href?: string; tone: string };
const TONE = {
  lease: "bg-sky-100 text-sky-800", rent: "bg-emerald-100 text-emerald-800", task: "bg-amber-100 text-amber-800",
  maint: "bg-purple-100 text-purple-800", attn: "bg-red-100 text-red-800", evict: "bg-red-50 text-red-900 border border-red-200",
};
const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

export default async function Calendar({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const { month } = await searchParams;
  const { sb } = await requireStaff();
  const t0 = today();
  const m = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "") ? month! : t0.slice(0, 7);
  const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  const first = ymd(y, mo, 1), days = new Date(y, mo, 0).getDate(), last = ymd(y, mo, days);
  const prev = mo === 1 ? `${y - 1}-12` : `${y}-${pad(mo - 1)}`, next = mo === 12 ? `${y + 1}-01` : `${y}-${pad(mo + 1)}`;
  const label = new Date(y, mo - 1, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });
  // attention items are bucketed by Eastern calendar day; fetch a day of slack on each side
  const aFrom = new Date(Date.UTC(y, mo - 1, 1) - 864e5).toISOString(), aTo = new Date(Date.UTC(y, mo, 1) + 864e5).toISOString();

  const [starts, ends, tasks, maint, attn] = await Promise.all([
    sb.from("leases").select("id, start_date, units(unit_number, properties(name))").gte("start_date", first).lte("start_date", last),
    sb.from("leases").select("id, end_date, units(unit_number, properties(name))").gte("end_date", first).lte("end_date", last),
    sb.from("tasks").select("id, title, due_date").eq("status", "open").gte("due_date", first).lte("due_date", last),
    sb.from("maintenance_requests").select("id, title, scheduled_for").gte("scheduled_for", first).lte("scheduled_for", last).not("status", "in", "(done,cancelled)"),
    sb.from("attention_items").select("created_at").gte("created_at", aFrom).lte("created_at", aTo),
  ]);
  const { data: gcal } = await sb.from("calendar_events").select("id, title, starts_at, all_day, html_link").gte("starts_at", aFrom).lte("starts_at", aTo).order("starts_at");

  const byDay = new Map<string, Ev[]>();
  const add = (d: string | null | undefined, e: Ev) => { if (d) byDay.set(d, [...(byDay.get(d) ?? []), e]); };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where = (l: any) => `${l.units?.properties?.name ?? ""} #${l.units?.unit_number ?? ""}`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const l of (starts.data ?? []) as any[]) add(l.start_date, { text: `Lease starts ${where(l)}`, href: `/leases/${l.id}`, tone: TONE.lease });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const l of (ends.data ?? []) as any[]) add(l.end_date, { text: `Lease ends ${where(l)}`, href: `/leases/${l.id}`, tone: TONE.lease });
  add(first, { text: "Rent due", tone: TONE.rent });
  for (const t of tasks.data ?? []) add(t.due_date, { text: t.title, href: "/tasks", tone: TONE.task });
  for (const r of maint.data ?? []) add(r.scheduled_for, { text: r.title, href: `/maintenance/${r.id}`, tone: TONE.maint });
  for (const e of gcal ?? []) {
    const d = new Date(e.starts_at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    const time = e.all_day ? "" : new Date(e.starts_at).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" }) + " ";
    if (d >= first && d <= last) add(d, { text: `${time}${e.title}`, href: e.html_link ?? "/collections", tone: TONE.evict });
  }
  const attnCount = new Map<string, number>();
  for (const a of attn.data ?? []) {
    const d = new Date(a.created_at).toLocaleDateString("en-CA", { timeZone: "America/New_York" });
    if (d >= first && d <= last) attnCount.set(d, (attnCount.get(d) ?? 0) + 1);
  }

  const lead = new Date(y, mo - 1, 1).getDay();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="h1">{label}</h1>
        <div className="flex gap-2"><Link className="btn-ghost" href={`/calendar?month=${prev}`}>← Prev</Link><Link className="btn-ghost" href="/calendar">Today</Link><Link className="btn-ghost" href={`/calendar?month=${next}`}>Next →</Link></div>
      </div>
      <div className="flex flex-wrap gap-2 text-xs">
        <span className={`badge ${TONE.lease}`}>Lease start / end</span><span className={`badge ${TONE.rent}`}>Rent due</span>
        <span className={`badge ${TONE.task}`}>Task due</span><span className={`badge ${TONE.maint}`}>Maintenance scheduled</span><span className={`badge ${TONE.attn}`}>Attention items created</span><span className={`badge ${TONE.evict}`}>Evictions calendar (Google)</span>
      </div>
      <div className="overflow-x-auto">
        <div className="grid min-w-[44rem] grid-cols-7 gap-px rounded-xl border border-slate-200 bg-slate-200 text-xs">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="bg-slate-50 px-2 py-1 font-semibold uppercase text-slate-500">{d}</div>)}
          {cells.map((d, i) => {
            if (!d) return <div key={i} className="min-h-24 bg-slate-50" />;
            const key = ymd(y, mo, d), evs = byDay.get(key) ?? [], ac = attnCount.get(key) ?? 0;
            return (
              <div key={i} className={`min-h-24 space-y-1 p-1.5 ${key === t0 ? "bg-emerald-50" : "bg-white"}`}>
                <div className={`font-medium ${key === t0 ? "text-emerald-800" : "text-slate-600"}`}>{d}</div>
                {evs.map((e, j) => {
                  const cls = `block truncate rounded px-1 py-0.5 ${e.tone}`;
                  return e.href ? <Link key={j} href={e.href} className={cls} title={e.text}>{e.text}</Link> : <div key={j} className={cls}>{e.text}</div>;
                })}
                {ac > 0 && <Link href="/communications" className={`block rounded px-1 py-0.5 ${TONE.attn}`}>{ac} attention item{ac === 1 ? "" : "s"}</Link>}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
