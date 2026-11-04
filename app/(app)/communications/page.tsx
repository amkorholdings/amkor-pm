import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { Flash, Field } from "@/components/ui";
import { Timeline, when, type Comm } from "@/components/comms";
import { resolveAttention, assignAttention, sendAgentUpdate } from "../actions";

export const dynamic = "force-dynamic";
const AGENTS = ["all", "Leah", "April", "Collin", "Veronica", "Emily"];

export default async function CommunicationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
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
        <div><h1 className="h1">Communications</h1><p className="text-sm text-slate-600">Every text, call, email and web chat from Leah, April, Collin, Veronica and Emily, in one place.</p></div>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-6">
          <div className="card">
            <form className="flex flex-wrap items-end gap-2">
              <Field label="Search"><input name="q" defaultValue={q} className="input" placeholder="name, phone, email or words" /></Field>
              <Field label="Channel"><select name="channel" defaultValue={channel} className="input"><option value="">All</option><option value="sms">Texts</option><option value="call">Calls</option><option value="voicemail">Voicemail</option><option value="email">Email</option><option value="webchat">Web chat</option><option value="note">Notes</option></select></Field>
              <Field label="Agent"><select name="agent" defaultValue={agent} className="input"><option value="">All</option>{AGENTS.slice(1).map((a) => <option key={a}>{a}</option>)}</select></Field>
              {thread && <input type="hidden" name="thread" value={thread} />}
              <button className="btn">Filter</button>
              {(q || channel || agent || thread) && <Link className="btn-ghost" href="/communications">Clear</Link>}
            </form>
          </div>
          <div className="card">
            {thread && <div className="mb-2 text-sm text-slate-600">Conversation with <b>{comms?.[0]?.person_name ?? thread}</b> across every channel</div>}
            <Timeline items={(comms ?? []) as Comm[]} empty="Nothing here yet. Once Quo, Retell and the Make scenarios are pointed at amkor-pm, everything they handle shows up here." />
          </div>
        </div>

        <div className="space-y-6">
          <div className="card">
            <div className="flex items-center justify-between">
              <div className="h2">Needs attention</div>
              <div className="text-xs"><Link className={view === "open" ? "font-semibold" : "link"} href="/communications?view=open">Open</Link> · <Link className={view === "done" ? "font-semibold" : "link"} href="/communications?view=done">Done</Link></div>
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
                    {a.thread_key && <Link className="link" href={`/communications?thread=${encodeURIComponent(a.thread_key)}`}>Conversation</Link>}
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
                  {a.status !== "done" && (
                    <form action={sendAgentUpdate} className="mt-2 flex gap-2">
                      <input type="hidden" name="attention_id" value={a.id} /><input type="hidden" name="thread_key" value={a.thread_key ?? ""} /><input type="hidden" name="agent" value={a.agent ?? "all"} /><input type="hidden" name="resolve" value="1" />
                      <input name="body" className="input text-sm" placeholder={`Tell ${a.agent ?? "the agent"} what to do…`} required />
                      <button className="btn-ghost whitespace-nowrap text-xs">Send &amp; done</button>
                    </form>
                  )}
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
