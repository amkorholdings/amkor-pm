import Link from "next/link";
import { requireStaff } from "@/lib/auth";
import { date } from "@/lib/format";
import { Flash } from "@/components/ui";

export const dynamic = "force-dynamic";

export default async function KnowledgeBase({ searchParams }: { searchParams: Promise<{ error?: string; message?: string }> }) {
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const { data } = await sb.from("kb_entries").select("id, key, title, agent, version, updated_at, pushed_at, push_note").order("key");
  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings" className="link text-sm">← Settings</Link>
        <h1 className="h1">Knowledge base</h1>
        <p className="text-sm text-slate-600">The policies, process and FAQ the leasing agents read. Saving here updates the Make record (when the webhook is set in Settings) and keeps every older version.</p>
      </div>
      <Flash error={sp.error} message={sp.message} />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>Title</th><th>Key</th><th>Agent</th><th className="text-right">Version</th><th>Updated</th><th>Pushed to Make</th></tr></thead>
          <tbody>
            {(data ?? []).map((e) => (
              <tr key={e.id}>
                <td><Link className="link" href={`/settings/knowledge-base/${encodeURIComponent(e.key)}`}>{e.title}</Link></td>
                <td><code>{e.key}</code></td>
                <td>{e.agent}</td>
                <td className="text-right">{e.version}</td>
                <td>{date(e.updated_at)}</td>
                <td>{e.pushed_at ? date(e.pushed_at) : <span className="text-slate-400">never</span>}{e.push_note && e.push_note !== "ok" ? <span className="ml-1 text-xs text-red-700">({e.push_note})</span> : null}</td>
              </tr>
            ))}
            {(data ?? []).length === 0 && <tr><td colSpan={6} className="text-slate-500">No entries.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
