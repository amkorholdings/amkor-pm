import Link from "next/link";

export type CalEvent = { id: string; title: string; starts_at: string; ends_at: string | null; all_day: boolean; location: string | null; html_link: string | null };

const kind = (t: string) => /COURT/.test(t) ? "bg-red-100 text-red-800" : /LOCKOUT/.test(t) ? "bg-red-100 text-red-800" : /DEADLINE|LAST DAY/.test(t) ? "bg-amber-100 text-amber-800" : /FILE|WRIT|APPEAL/.test(t) ? "bg-purple-100 text-purple-800" : "bg-slate-100 text-slate-700";
const whenOf = (e: CalEvent) => {
  const d = new Date(e.starts_at);
  const day = d.toLocaleDateString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric" });
  return e.all_day ? day : `${day} ${d.toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit" })}`;
};

/** Upcoming entries from the Google "Evictions" calendar, as mirrored into amkor-pm. */
export function EvictionsCalendar({ events, calendarId, compact = false }: { events: CalEvent[]; calendarId?: string; compact?: boolean }) {
  const gcal = calendarId ? `https://calendar.google.com/calendar/u/0/r?cid=${encodeURIComponent(calendarId)}` : "https://calendar.google.com/";
  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <div className="h2">Evictions calendar</div>
        <div className="text-xs"><a className="link" href={gcal} target="_blank">Open in Google Calendar</a> · <Link className="link" href="/calendar">Month view</Link></div>
      </div>
      {!events.length && <p className="text-sm text-slate-500">Nothing scheduled in the next 30 days.</p>}
      <div className="divide-y divide-slate-100">
        {events.slice(0, compact ? 8 : 40).map((e) => (
          <div key={e.id} className="flex items-start gap-3 py-2 text-sm">
            <div className="w-28 shrink-0 text-xs text-slate-500">{whenOf(e)}</div>
            <div className="min-w-0">
              <span className={`badge ${kind(e.title)}`}>{e.title.split(":")[0].split(" - ")[0]}</span>
              <span className="ml-2">{e.title.includes(":") ? e.title.slice(e.title.indexOf(":") + 1).trim() : ""}</span>
              {e.location && !compact && <div className="text-xs text-slate-500">{e.location}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
