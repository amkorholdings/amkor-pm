import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { date, today } from "@/lib/format";
import { Badge, Field, Flash } from "@/components/ui";
import { createTask, setTaskDone } from "../actions";

export const dynamic = "force-dynamic";
type Task = { id: string; title: string; detail: string | null; due_date: string | null; status: string; priority: string; assigned_to: string | null; completed_at: string | null; assignee: { full_name: string | null } | null };

export default async function Tasks({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { sb, user } = await requireStaff();
  const mine = sp.who === "mine", showDone = sp.done === "1";
  let q = sb.from("tasks").select("id, title, detail, due_date, status, priority, assigned_to, completed_at, assignee:profiles!tasks_assigned_to_fkey(full_name)")
    .eq("status", showDone ? "done" : "open").limit(500);
  if (mine) q = q.eq("assigned_to", user.id);
  q = showDone ? q.order("completed_at", { ascending: false }) : q.order("due_date", { ascending: true, nullsFirst: false });
  const [{ data }, { data: staff }] = await Promise.all([q, sb.from("profiles").select("id, full_name").in("role", ["manager", "staff"])]);
  const tasks = (data ?? []) as unknown as Task[];
  const t0 = today();
  const link = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(mine ? { who: "mine" } : {}), ...(showDone ? { done: "1" } : {}), ...extra });
    for (const [k, v] of [...p]) if (v === "") p.delete(k);
    const s = p.toString(); return s ? `/tasks?${s}` : "/tasks";
  };

  return (
    <div className="space-y-6">
      <h1 className="h1">Tasks</h1>
      <Flash error={sp.error} message={sp.message} />
      <div className="flex flex-wrap gap-4 text-sm">
        <span>Show: <Link className={mine ? "link" : "font-semibold"} href={link({ who: "" })}>Everyone</Link> · <Link className={mine ? "font-semibold" : "link"} href={link({ who: "mine" })}>Mine</Link></span>
        <span><Link className={showDone ? "font-semibold" : "link"} href={link({ done: showDone ? "" : "1" })}>{showDone ? "Showing completed — back to open" : "Show completed"}</Link></span>
      </div>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Task</th><th>Due</th><th>Priority</th><th>Assigned</th><th></th></tr></thead>
          <tbody>
            {tasks.map((t) => (
              <tr key={t.id}>
                <td><div className={`font-medium ${t.status === "done" ? "text-slate-500 line-through" : ""}`}>{t.title}</div>{t.detail && <div className="text-xs text-slate-500">{t.detail}</div>}</td>
                <td className={t.status === "open" && t.due_date && t.due_date < t0 ? "font-medium text-red-700" : ""}>{date(t.due_date)}</td>
                <td><Badge value={t.priority} /></td>
                <td>{t.assignee?.full_name ?? <span className="text-slate-400">—</span>}</td>
                <td className="text-right">
                  <form action={setTaskDone}><input type="hidden" name="id" value={t.id} /><input type="hidden" name="done" value={t.status === "done" ? "0" : "1"} />
                    <button className="btn-ghost">{t.status === "done" ? "Reopen" : "Done"}</button></form>
                </td>
              </tr>
            ))}
            {tasks.length === 0 && <tr><td colSpan={5} className="text-slate-500">{showDone ? "No completed tasks." : "Nothing to do."}</td></tr>}
          </tbody>
        </table>
      </div>
      <form action={createTask} className="card grid max-w-3xl gap-3 sm:grid-cols-4">
        <div className="h2 sm:col-span-4">Add a task</div>
        <Field label="Title" className="sm:col-span-4"><input name="title" className="input" required /></Field>
        <Field label="Detail" className="sm:col-span-4"><input name="detail" className="input" /></Field>
        <Field label="Due"><input type="date" name="due_date" className="input" /></Field>
        <Field label="Priority"><select name="priority" defaultValue="normal" className="input"><option>high</option><option>normal</option><option>low</option></select></Field>
        <Field label="Assign to" className="sm:col-span-2"><select name="assigned_to" defaultValue={user.id} className="input"><option value="">(nobody)</option>{(staff ?? []).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</select></Field>
        <div className="sm:col-span-4"><button className="btn">Add task</button></div>
      </form>
    </div>
  );
}
