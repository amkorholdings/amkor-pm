import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { Field, Flash } from "@/components/ui";
import { when } from "@/components/comms";
import { restoreKbVersion, saveKbEntry } from "../../../actions";

export const dynamic = "force-dynamic";

export default async function KbEdit({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<{ error?: string; message?: string }> }) {
  const { key: rawKey } = await params;
  const key = decodeURIComponent(rawKey);
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const { data: e } = await sb.from("kb_entries").select("*").eq("key", key).maybeSingle();
  if (!e) notFound();
  const { data: versions } = await sb.from("kb_versions").select("id, version, saved_at, saved_by, note, body").eq("entry_id", e.id).order("version", { ascending: false }).limit(50);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/settings/knowledge-base" className="link text-sm">← Knowledge base</Link>
        <h1 className="h1">{e.title}</h1>
        <div className="text-sm text-slate-500">
          <code>{e.key}</code> · version {e.version} · updated {when(e.updated_at)}{e.updated_by ? ` by ${e.updated_by}` : ""}
          {e.pushed_at ? ` · pushed to Make ${when(e.pushed_at)}` : " · not pushed to Make yet"}{e.push_note && e.push_note !== "ok" ? ` (${e.push_note})` : ""}
        </div>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <form action={saveKbEntry} className="card space-y-3">
        <input type="hidden" name="key" value={e.key} />
        <textarea name="body" className="input font-mono text-xs" rows={40} defaultValue={e.body} />
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Change note" className="min-w-64 flex-1"><input name="note" className="input" placeholder="What changed and why" /></Field>
          <button className="btn">Save</button>
        </div>
      </form>

      <div className="card overflow-x-auto">
        <div className="h2">Earlier versions</div>
        <table className="table">
          <thead><tr><th className="text-right">Version</th><th>Saved</th><th>By</th><th>Note</th><th /></tr></thead>
          <tbody>
            {(versions ?? []).map((v) => (
              <tr key={v.id}>
                <td className="text-right">{v.version}</td>
                <td className="whitespace-nowrap">{when(v.saved_at)}</td>
                <td>{v.saved_by ?? "—"}</td>
                <td>{v.note ?? ""}
                  <details><summary className="link cursor-pointer text-xs">View</summary><pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 text-xs">{v.body}</pre></details>
                </td>
                <td className="text-right">
                  <form action={restoreKbVersion}>
                    <input type="hidden" name="key" value={e.key} /><input type="hidden" name="version_id" value={v.id} />
                    <button className="btn-ghost px-2 py-1 text-xs">Restore</button>
                  </form>
                </td>
              </tr>
            ))}
            {(versions ?? []).length === 0 && <tr><td colSpan={5} className="text-slate-500">No earlier versions yet.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
