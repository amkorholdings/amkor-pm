import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Flash, Field } from "@/components/ui";
import { Timeline, when, type Comm } from "@/components/comms";
import { resolveAttention, assignAttention, sendAgentUpdate } from "../actions";
import { replyToThread, markThreadDone, markThreadUnread, snoozeThread } from "./inbox-actions";
import {
  type InboxThread, KIND_LABEL, KIND_TONE, CHANNEL_LABEL, fmtPhone, threadName, ago, pipelineSteps, suggestedNextStep,
} from "@/lib/inbox";

export const dynamic = "force-dynamic";
const AGENTS = ["all", "Leah", "April", "Colin", "Veronica", "Emily"];
const REPLY_AGENTS = ["Leah", "April", "Sakura", "Colin", "Veronica", "Corey"];

const FOLDERS: { key: string; label: string }[] = [
  { key: "needs", label: "Needs you" }, { key: "all", label: "All" }, { key: "prospect", label: "Prospects" },
  { key: "applicant", label: "Applicants" }, { key: "tenant", label: "Tenants" }, { key: "vendor", label: "Vendors" },
];

export default async function CommunicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  if (sp.tab === "timeline" || sp.thread) return <TimelineView sp={sp} />;
  const { sb } = await requireStaff();
  const folder = sp.f ?? "needs", q = (sp.q ?? "").trim(), sel = sp.t ?? "";

  let lq = sb.from("inbox_view").select("*").order("is_new", { ascending: false }).order("last_activity_at", { ascending: false, nullsFirst: false }).limit(200);
  if (folder === "needs") lq = lq.eq("needs_you", true);
  else if (folder === "applicant") lq = lq.in("person_kind", ["applicant"]);
  else if (folder === "prospect") lq = lq.in("person_kind", ["prospect", "unknown"]);
  else if (folder !== "all") lq = lq.eq("person_kind", folder);
  if (q) { const d = q.replace(/\D/g, ""); lq = d.length >= 7 ? lq.like("thread_key", `%${d}%`) : lq.or(`display_name.ilike.%${q}%,email.ilike.%${q}%,last_preview.ilike.%${q}%,desired_unit.ilike.%${q}%`); }

  const [{ data: list }, { count: needsCount }, { count: newCount }] = await Promise.all([
    lq,
    sb.from("inbox_threads").select("thread_key", { count: "exact", head: true }).eq("needs_you", true),
    sb.from("inbox_view").select("thread_key", { count: "exact", head: true }).eq("is_new", true),
  ]);
  const threads = (list ?? []) as InboxThread[];

  let thread: InboxThread | null = null, comms: Comm[] = [];
  if (sel) {
    const [{ data: t }, { data: c }] = await Promise.all([
      sb.from("inbox_view").select("*").eq("thread_key", sel).maybeSingle(),
      sb.from("communications").select("*").eq("thread_key", sel).order("occurred_at", { ascending: true }).limit(300),
    ]);
    thread = (t as InboxThread) ?? null; comms = (c ?? []) as Comm[];
    if (thread) await sb.from("inbox_threads").update({ seen_at: new Date().toISOString(), unread_count: 0 }).eq("thread_key", sel);
  }
  const qs = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(folder !== "needs" ? { f: folder } : {}), ...(q ? { q } : {}), ...extra });
    const str = p.toString(); return `/communications${str ? `?${str}` : ""}`;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="h1">Inbox</h1>
          <p className="text-sm text-slate-600">Every prospect, applicant, tenant and vendor conversation — texts, calls, email and Facebook — one person per row, newest on top.</p>
        </div>
        <div className="flex gap-2 text-sm">
          <span className="badge bg-red-100 text-red-800">{newCount ?? 0} new</span>
          <span className="badge bg-amber-100 text-amber-800">{needsCount ?? 0} need you</span>
          <Link className="btn-ghost text-xs" href="/communications?tab=timeline">Full timeline &amp; agent updates</Link>
        </div>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="grid gap-4 lg:grid-cols-[380px_minmax(0,1fr)]">
        <div className={`card !p-0 ${thread ? "hidden lg:block" : ""}`}>
          <div className="border-b border-slate-100 p-3">
            <div className="mb-2 flex flex-wrap gap-1">
              {FOLDERS.map((x) => (
                <Link key={x.key} href={`/communications?${new URLSearchParams({ ...(x.key !== "needs" ? { f: x.key } : {}), ...(q ? { q } : {}) })}`}
                  className={`rounded-full px-3 py-1 text-xs font-medium ${folder === x.key ? "bg-emerald-700 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
                  {x.label}{x.key === "needs" && needsCount ? ` (${needsCount})` : ""}
                </Link>
              ))}
            </div>
            <form className="flex gap-2">
              {folder !== "needs" && <input type="hidden" name="f" value={folder} />}
              <input name="q" defaultValue={q} className="input" placeholder="Search name, phone, email, unit…" />
              <button className="btn-ghost">Go</button>
            </form>
          </div>
          <div className="max-h-[75vh] divide-y divide-slate-100 overflow-y-auto">
            {!threads.length && <p className="p-4 text-sm text-slate-500">{folder === "needs" ? "Nothing waiting on you." : "No conversations here yet."}</p>}
            {threads.map((t) => {
              const active = t.thread_key === sel;
              return (
                <Link key={t.thread_key} href={qs({ t: t.thread_key })}
                  className={`block px-3 py-3 ${active ? "bg-emerald-50" : t.is_new ? "bg-amber-50 hover:bg-amber-100" : "hover:bg-slate-50"} ${t.is_new ? "border-l-4 border-amber-500" : "border-l-4 border-transparent"}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <div className={`truncate text-sm ${t.is_new || t.unread_count ? "font-semibold text-slate-900" : "text-slate-800"}`}>
                      {threadName(t)}
                      {t.unread_count > 0 && <span className="ml-1 rounded-full bg-emerald-700 px-1.5 text-[10px] text-white">{t.unread_count}</span>}
                    </div>
                    <div className="shrink-0 text-xs text-slate-500">{ago(t.last_activity_at)}</div>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1">
                    <span className={`badge !py-0 text-[10px] ${KIND_TONE[t.person_kind] ?? KIND_TONE.unknown}`}>{KIND_LABEL[t.person_kind] ?? t.person_kind}</span>
                    {t.priority === "high" && <span className="badge !py-0 bg-red-100 text-[10px] text-red-800">Urgent</span>}
                    {t.desired_unit && <span className="truncate text-[11px] text-slate-500">{t.desired_unit}</span>}
                  </div>
                  {t.needs_you && t.needs_you_reason && <div className="mt-1 truncate text-xs font-medium text-amber-800">⚑ {t.needs_you_reason}</div>}
                  <div className="mt-0.5 line-clamp-2 text-xs text-slate-600">
                    {t.last_direction === "inbound" ? "" : t.last_agent ? `${t.last_agent}: ` : ""}{t.last_preview}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>

        <div className={thread ? "" : "hidden lg:block"}>
          {!thread ? (
            <div className="card flex h-64 items-center justify-center text-sm text-slate-500">Pick a conversation on the left.</div>
          ) : <ThreadPane t={thread} comms={comms} backHref={qs({})} />}
        </div>
      </div>
    </div>
  );
}

function ThreadPane({ t, comms, backHref }: { t: InboxThread; comms: Comm[]; backHref: string }) {
  const steps = pipelineSteps(t);
  const next = suggestedNextStep(t);
  const profileHref = t.tenant_id ? `/tenants/${t.tenant_id}` : t.prospect_id ? `/leasing/prospects/${t.prospect_id}` : null;
  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <Link href={backHref} className="link text-xs lg:hidden">← All conversations</Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold text-slate-900">{threadName(t)}</h2>
              <span className={`badge ${KIND_TONE[t.person_kind] ?? KIND_TONE.unknown}`}>{KIND_LABEL[t.person_kind] ?? t.person_kind}</span>
              {t.lead_source && <span className="badge bg-slate-100 text-slate-600">{t.lead_source}</span>}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-600">
              {t.phone && <a className="link" href={`tel:+${t.phone}`}>{fmtPhone(t.phone)}</a>}
              {t.email && <a className="link" href={`mailto:${t.email}`}>{t.email}</a>}
              {t.desired_unit && <span>Wants: {t.desired_unit}</span>}
              {(t.channels ?? []).length > 0 && <span>{t.channels.map((c) => CHANNEL_LABEL[c] ?? c).join(" · ")}</span>}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {profileHref && <Link className="btn-ghost text-xs" href={profileHref}>Open {t.tenant_id ? "tenant" : "applicant"} file</Link>}
            <form action={markThreadDone}><input type="hidden" name="thread_key" value={t.thread_key} /><button className="btn-ghost text-xs">✓ Done</button></form>
            <form action={snoozeThread}><input type="hidden" name="thread_key" value={t.thread_key} /><button className="btn-ghost text-xs">Snooze 1 day</button></form>
            <form action={markThreadUnread}><input type="hidden" name="thread_key" value={t.thread_key} /><button className="btn-ghost text-xs">Mark unread</button></form>
          </div>
        </div>

        {steps && (
          <div>
            <div className="flex items-center gap-1 overflow-x-auto pb-1">
              {steps.map((s, i) => (
                <div key={s.key} className="flex items-center gap-1">
                  <div className={`whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-medium ${
                    s.state === "done" ? "bg-emerald-600 text-white" : s.state === "current" ? "bg-amber-400 text-amber-950 ring-2 ring-amber-200" : s.state === "blocked" ? "bg-red-500 text-white" : "bg-slate-100 text-slate-500"}`}>
                    {s.state === "done" ? "✓ " : ""}{s.label}
                  </div>
                  {i < steps.length - 1 && <div className={`h-0.5 w-3 ${s.state === "done" ? "bg-emerald-500" : "bg-slate-200"}`} />}
                </div>
              ))}
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Stage: {t.lead_stage ?? "—"}{t.income_verification ? ` · Income: ${t.income_verification}` : ""}{t.id_verification_status ? ` · ID: ${t.id_verification_status}` : ""}{t.showing_status ? ` · Showing: ${t.showing_status}` : ""}
            </div>
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          {t.needs_you && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-amber-800">Needs you</div>
              <div className="mt-1 text-sm text-amber-950">{t.needs_you_reason ?? "An agent asked for your input."}</div>
              {t.first_flagged_at && <div className="mt-1 text-xs text-amber-700">Waiting since {when(t.first_flagged_at)}</div>}
            </div>
          )}
          {next && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-3">
              <div className="text-xs font-semibold uppercase tracking-wide text-sky-800">Next step to move them forward</div>
              <div className="mt-1 text-sm text-sky-950">{next}</div>
            </div>
          )}
          {t.summary && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 md:col-span-2">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">Where things stand{t.summary_at ? ` · ${when(t.summary_at)}` : ""}</div>
              <div className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{t.summary}</div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="max-h-[55vh] space-y-3 overflow-y-auto pr-1">
          {!comms.length && <p className="text-sm text-slate-500">No messages stored for this person yet — the agents flagged them from their own records. Messages appear here once texts, calls and email are flowing into AmkorPM.</p>}
          {comms.map((c) => <Bubble key={c.id} c={c} />)}
        </div>
      </div>

      <div className="card">
        <form action={replyToThread} className="space-y-2">
          <input type="hidden" name="thread_key" value={t.thread_key} />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600">Tell</span>
            <select name="agent" defaultValue={t.person_kind === "tenant" ? "Collin" : t.person_kind === "vendor" ? "Corey" : "Leah"} className="rounded-lg border border-slate-300 px-2 py-1 text-sm">
              {REPLY_AGENTS.map((a) => <option key={a}>{a}</option>)}
            </select>
            <span className="text-slate-600">what to do{t.phone ? " — they text the person right away" : " (email-only contact: queued for the agents)"}</span>
          </div>
          <textarea name="body" rows={3} className="input" required placeholder={`e.g. "Tell her the home at ${t.desired_unit ?? "Cedar St #8"} is still available and send the showing link."`} />
          <div className="flex flex-wrap gap-2">
            <button name="mode" value="agent" className="btn">Send to agent</button>
            <button name="mode" value="note" className="btn-ghost">Save note only</button>
            <span className="self-center text-xs text-slate-500">Either one marks this conversation answered and removes it from “Needs you”.</span>
          </div>
        </form>
      </div>
    </div>
  );
}

function Bubble({ c }: { c: Comm }) {
  const inbound = c.direction === "inbound", note = c.channel === "note";
  const text = c.body ?? c.summary ?? (c.transcript ? c.transcript.slice(0, 600) : "");
  return (
    <div className={`flex ${inbound ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm ${inbound ? "bg-slate-100 text-slate-900" : note ? "border border-yellow-200 bg-yellow-50 text-slate-900" : "bg-emerald-600 text-white"}`}>
        <div className={`mb-0.5 text-[11px] ${inbound ? "text-slate-500" : note ? "text-yellow-800" : "text-emerald-100"}`}>
          {CHANNEL_LABEL[c.channel] ?? c.channel} · {inbound ? (c.person_name ?? "Them") : (c.agent ?? "Amkor")} · {when(c.occurred_at)}
        </div>
        {c.subject && <div className="font-medium">{c.subject}</div>}
        {text && <div className="whitespace-pre-wrap">{text}</div>}
        {(c.transcript || c.recording_url || c.source_url) && (
          <div className="mt-1 flex gap-3 text-xs">
            {c.transcript && <details><summary className="cursor-pointer underline">Transcript</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-white/80 p-2 text-xs text-slate-800">{c.transcript}</pre></details>}
            {c.recording_url && <a className="underline" href={c.recording_url} target="_blank">Recording</a>}
            {c.source_url && <a className="underline" href={c.source_url} target="_blank">Open in {c.provider}</a>}
          </div>
        )}
      </div>
    </div>
  );
}

async function TimelineView({ sp }: { sp: Record<string, string | undefined> }) {
  const { sb } = await requireStaff();
  const channel = sp.channel ?? "", agent = sp.agent ?? "", q = (sp.q ?? "").trim(), thread = sp.thread ?? "", view = sp.view ?? "open";

  let cq = sb.from("communications").select("*").order("occurred_at", { ascending: false }).limit(150);
  if (channel) cq = cq.eq("channel", channel);
  if (agent) cq = cq.eq("agent", agent);
  if (thread) cq = cq.eq("thread_key", thread);
  if (q) { const d = q.replace(/\D/g, ""); cq = d.length >= 7 ? cq.like("phone", `%${d}%`) : cq.or(`person_name.ilike.%${q}%,email.ilike.%${q}%,body.ilike.%${q}%,subject.ilike.%${q}%,summary.ilike.%${q}%`); }
  const [{ data: comms }, { data: items }, { data: staff }, { data: updates }] = await Promise.all([
    cq,
    sb.from("attention_items").select("*, assignee:profiles!attention_items_assigned_to_fkey(full_name)").eq("status", view === "done" ? "done" : "open").order("priority", { ascending: false }).order("created_at", { ascending: false }).limit(100),
    sb.from("profiles").select("id, full_name").in("role", ["manager", "staff"]),
    sb.from("agent_updates").select("id, agent, body, status, created_at, author_name").order("created_at", { ascending: false }).limit(8),
  ]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="h1">Communications timeline</h1><p className="text-sm text-slate-600">Every text, call, email and web chat from Leah, April, Collin, Veronica and Emily, in one place.</p></div>
        <Link className="btn-ghost" href="/communications">← Back to Inbox</Link>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <div className="card">
            <form className="flex flex-wrap items-end gap-2">
              <input type="hidden" name="tab" value="timeline" />
              <Field label="Search"><input name="q" defaultValue={q} className="input" placeholder="name, phone, email or words" /></Field>
              <Field label="Channel"><select name="channel" defaultValue={channel} className="input"><option value="">All</option><option value="sms">Texts</option><option value="call">Calls</option><option value="voicemail">Voicemail</option><option value="email">Email</option><option value="webchat">Web chat</option><option value="note">Notes</option></select></Field>
              <Field label="Agent"><select name="agent" defaultValue={agent} className="input"><option value="">All</option>{AGENTS.slice(1).map((a) => <option key={a}>{a}</option>)}</select></Field>
              {thread && <input type="hidden" name="thread" value={thread} />}
              <button className="btn">Filter</button>
              {(q || channel || agent || thread) && <Link className="btn-ghost" href="/communications?tab=timeline">Clear</Link>}
            </form>
          </div>
          <div className="card">
            {thread && <div className="mb-2 text-sm text-slate-600">Conversation with <b>{comms?.[0]?.person_name ?? thread}</b> across every channel · <Link className="link" href={`/communications?t=${encodeURIComponent(thread)}`}>Open in Inbox</Link></div>}
            <Timeline items={(comms ?? []) as Comm[]} empty="Nothing here yet. Once Quo, Retell and the Make scenarios are pointed at amkor-pm, everything they handle shows up here." />
          </div>
        </div>

        <div className="space-y-6">
          <div className="card">
            <div className="flex items-center justify-between">
              <div className="h2">Needs attention (raw queue)</div>
              <div className="text-xs"><Link className={view === "open" ? "font-semibold" : "link"} href="/communications?tab=timeline&view=open">Open</Link> · <Link className={view === "done" ? "font-semibold" : "link"} href="/communications?tab=timeline&view=done">Done</Link></div>
            </div>
            {!items?.length && <p className="text-sm text-slate-500">{view === "done" ? "Nothing resolved yet." : "Nothing waiting on you."}</p>}
            <div className="divide-y divide-slate-100">
              {(items ?? []).map((a) => (
                <div key={a.id} className="py-3">
                  <div className="text-xs text-slate-500">{when(a.created_at)} · {a.agent ?? "Agent"}{a.priority === "high" ? " · HIGH" : ""}{a.assignee?.full_name ? ` · ${a.assignee.full_name}` : ""}</div>
                  <div className="text-sm font-medium">{a.tenant_id ? <Link className="link" href={`/tenants/${a.tenant_id}`}>{a.person_name}</Link> : a.person_name}{a.person_name ? " — " : ""}{a.headline}</div>
                  {a.detail && <div className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{a.detail}</div>}
                  {a.resolution && <div className="mt-1 text-xs text-emerald-800">Resolved: {a.resolution}</div>}
                  <div className="mt-2 flex flex-wrap gap-2 text-xs">
                    {a.thread_key && <Link className="link" href={`/communications?t=${encodeURIComponent(a.thread_key)}`}>Open in Inbox</Link>}
                    {a.link && <a className="link" href={a.link} target="_blank">Reply link</a>}
                    {a.status !== "done" && (
                      <>
                        <form action={resolveAttention}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="done" /><button className="link">Done</button></form>
                        <form action={resolveAttention}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="snoozed" /><button className="link">Snooze 1 day</button></form>
                        <form action={assignAttention} className="inline-flex items-center gap-1"><input type="hidden" name="id" value={a.id} />
                          <select name="assigned_to" defaultValue={a.assigned_to ?? ""} className="rounded border border-slate-300 px-1 py-0.5 text-xs"><option value="">Assign…</option>{(staff ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select>
                          <button className="link">Go</button></form>
                      </>
                    )}
                    {a.status === "done" && <form action={resolveAttention}><input type="hidden" name="id" value={a.id} /><input type="hidden" name="status" value="open" /><button className="link">Reopen</button></form>}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="card space-y-3">
            <div className="h2">Update the agents</div>
            <p className="text-xs text-slate-600">A standing instruction or correction, like the replies you used to send at the end of a notification text. It goes to the agents&apos; shared knowledge and is kept in the timeline.</p>
            <form action={sendAgentUpdate} className="space-y-2">
              <Field label="For"><select name="agent" className="input">{AGENTS.map((a) => <option key={a} value={a}>{a === "all" ? "All agents" : a}</option>)}</select></Field>
              <textarea name="body" rows={4} className="input" placeholder="e.g. Duke Energy is the power company everywhere except Christ Cornerstone (Energy United). Answer that directly, never defer to Eric." required />
              <button className="btn">Send to agents</button>
            </form>
            {!!updates?.length && (
              <div className="divide-y divide-slate-100 text-xs">
                {updates.map((u) => <div key={u.id} className="py-2"><span className="text-slate-500">{when(u.created_at)} · {u.agent} · {u.status}</span><div className="text-slate-800">{u.body}</div></div>)}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
