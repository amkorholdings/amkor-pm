import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { EvictionsCalendar, type CalEvent } from "@/components/calendar-widget";
import { money, date } from "@/lib/format";
import { Badge, Flash } from "@/components/ui";
import { updateCollection } from "../actions";

const STAGES: [string, string][] = [
  ["none", "New"],
  ["past_due", "1 · Past due (reminders days 2–5)"], ["promised", "2 · Promised to pay"], ["broken_promise", "3 · Broken promise"],
  ["notice_sent", "4 · Notice sent (10-day / 60-day, on the 6th)"], ["deadline_day", "5 · Deadline day final notice"], ["mail_door_knock", "5b · Mailed letter + door knock"],
  ["file", "6 · File (deadline passed, still owing)"], ["on_hold", "On hold"],
  ["eviction_filed", "7 · Eviction filed — Collin calls clerk until accepted"], ["eviction_accepted", "8 · Accepted — court date, sheriff packet"],
  ["continued", "8a · Continued"], ["dismissed", "8b · Dismissed"], ["won_awaiting_appeal", "9 · Won — 10-day appeal clock + move-out track"],
  ["appeal_filed", "10a · Appeal filed"], ["writ_ready", "10b · Writ ready"], ["writ_filed", "11 · Writ filed — Collin calls clerk"], ["writ_accepted", "12 · Writ accepted — sheriff lockout date"],
  ["lockout_scheduled", "13 · Lockout scheduled"], ["move_out", "14 · Move-out (inspect, invoice, final accounting)"],
  ["closed", "Closed"], ["collection_agency", "Collection agency"],
];

export default async function Collections({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const { error, message } = await searchParams;
  const { sb } = await requireStaff();
  const { data } = await sb.from("collections").select("*").order("past_due", { ascending: false });
  const nowIso = new Date(Date.now() - 6 * 3600e3).toISOString(), in60 = new Date(Date.now() + 60 * 864e5).toISOString();
  const [{ data: calEvents }, { data: calSettings }] = await Promise.all([
    sb.from("calendar_events").select("id, title, starts_at, ends_at, all_day, location, html_link").gte("starts_at", nowIso).lte("starts_at", in60).order("starts_at").limit(40),
    sb.from("settings").select("evictions_calendar_id").eq("id", 1).single(),
  ]);
  const rows = data ?? [];
  const total = rows.reduce((s, r) => s + Number(r.past_due), 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="h1">Collections</h1>
          <p className="text-sm text-slate-500">{rows.length} past-due lease{rows.length === 1 ? "" : "s"} · {money(total)} outstanding. Leases drop off automatically once they're current.</p>
        </div>
        <a className="btn-ghost" href="/collections/export">Download CSV</a>
      </div>
      <Flash error={error} message={message} />
      <EvictionsCalendar events={(calEvents ?? []) as CalEvent[]} calendarId={calSettings?.evictions_calendar_id} />
      <div className="space-y-3">
        {rows.map((r) => (
          <div key={r.lease_id} className="card">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-base font-semibold">
                  <Link href={`/leases/${r.lease_id}`} className="hover:underline">{r.tenant_names}</Link>
                  <span className="ml-2 text-sm font-normal text-slate-500">{r.property_name} #{r.unit_number}</span>
                  {r.lease_status === "eviction" && <span className="ml-2"><Badge value="eviction" /></span>}
                </div>
                <div className="text-sm text-slate-600">
                  {r.phones && <a href={`tel:${String(r.phones).split(",")[0].replace(/\D/g, "")}`} className="link">{r.phones}</a>}
                  {r.emails && <span> · {r.emails}</span>}
                  {r.languages && r.languages !== "en" && <span className="ml-2 badge bg-amber-100 text-amber-800">{r.languages}</span>}
                </div>
              </div>
              <div className="text-right">
                <div className="text-xl font-semibold text-red-700">{money(r.past_due)}</div>
                <div className="text-xs text-slate-500">{r.days_late} days late · since {date(r.oldest_unpaid_due)} · last paid {date(r.last_payment_date)}</div>
                <div className="text-xs text-slate-500">0–30 {money(r.aging_0_30)} · 31–60 {money(r.aging_31_60)} · 61–90 {money(r.aging_61_90)} · 90+ {money(r.aging_90_plus)}</div>
              </div>
            </div>
            <form action={updateCollection} className="mt-3 grid gap-2 sm:grid-cols-[180px_150px_1fr_auto]">
              <input type="hidden" name="lease_id" value={r.lease_id} />
              <select name="stage" className="input" defaultValue={r.collection_stage}>
                {STAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <input name="promise_date" type="date" className="input" defaultValue={r.promise_date ?? ""} title="Promised payment date" />
              <input name="note" className="input" defaultValue={r.collection_note ?? ""} placeholder="Note (what was said, next step)" />
              <button className="btn-ghost">Save</button>
            </form>
            {r.last_contact_at && <div className="mt-1 text-xs text-slate-400">Last update {date(r.last_contact_at)}</div>}
          </div>
        ))}
        {rows.length === 0 && <div className="card text-slate-600">Nobody is past due. 🎉</div>}
      </div>
    </div>
  );
}
