import Link from "next/link";

export type Comm = {
  id: string; provider: string; channel: string; direction: string; agent: string | null; occurred_at: string;
  from_address: string | null; to_address: string | null; subject: string | null; body: string | null; transcript: string | null;
  summary: string | null; recording_url: string | null; source_url: string | null; duration_sec: number | null;
  thread_key: string | null; person_name: string | null; phone: string | null; email: string | null; tenant_id: string | null;
};

const icon: Record<string, string> = { sms: "SMS", call: "Call", voicemail: "VM", email: "Email", webchat: "Chat", note: "Note" };
const fmtPhone = (p: string | null) => p && p.length === 11 ? `(${p.slice(1, 4)}) ${p.slice(4, 7)}-${p.slice(7)}` : p ?? "";
export const when = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const mins = (s: number | null) => s == null ? "" : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function CommItem({ c, showPerson = true }: { c: Comm; showPerson?: boolean }) {
  const who = c.direction === "inbound" ? (c.person_name ?? fmtPhone(c.phone) ?? c.email ?? "Unknown") : (c.agent ?? "Amkor");
  const arrow = c.direction === "inbound" ? "→" : c.direction === "outbound" ? "←" : "·";
  const text = c.body ?? c.summary ?? (c.transcript ? c.transcript.slice(0, 300) : "");
  return (
    <div className="border-b border-slate-100 py-3 last:border-0">
      <div className="flex flex-wrap items-baseline gap-x-2 text-xs text-slate-500">
        <span className="font-medium text-slate-700">{when(c.occurred_at)}</span>
        <span className="badge bg-slate-100 text-slate-700">{icon[c.channel] ?? c.channel}</span>
        {c.agent && c.direction !== "inbound" && <span>{c.agent}</span>}
        <span>{arrow}</span>
        {showPerson && (c.tenant_id
          ? <Link className="link" href={`/tenants/${c.tenant_id}`}>{c.person_name ?? fmtPhone(c.phone)}</Link>
          : <span>{c.direction === "inbound" ? who : (c.person_name ?? fmtPhone(c.phone) ?? c.email ?? "")}</span>)}
        {c.duration_sec != null && <span>{mins(c.duration_sec)}</span>}
        <span className="text-slate-400">{c.provider}</span>
      </div>
      {c.subject && <div className="mt-1 text-sm font-medium">{c.subject}</div>}
      {text && <div className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{text}</div>}
      {(c.transcript || c.recording_url || c.source_url) && (
        <div className="mt-1 flex gap-3 text-xs">
          {c.transcript && <details><summary className="link cursor-pointer">Transcript</summary><pre className="mt-2 max-h-96 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{c.transcript}</pre></details>}
          {c.recording_url && <a className="link" href={c.recording_url} target="_blank">Recording</a>}
          {c.source_url && <a className="link" href={c.source_url} target="_blank">Open in {c.provider}</a>}
        </div>
      )}
    </div>
  );
}

export function Timeline({ items, showPerson = true, empty = "No communications yet." }: { items: Comm[]; showPerson?: boolean; empty?: string }) {
  if (!items.length) return <p className="text-sm text-slate-500">{empty}</p>;
  return <div>{items.map((c) => <CommItem key={c.id} c={c} showPerson={showPerson} />)}</div>;
}
