import { DECISIONS, DOC_KIND_LABEL, et, type Decision, type PersonFile } from "@/lib/review";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Eric's answers + documents on a person's file. Used on the review link page and on the tenant / applicant pages. */
export function PersonFilePanel({ file, title = "Your decisions & documents on file" }: { file: PersonFile; title?: string }) {
  const { responses, documents, applications } = file;
  return (
    <div className="card space-y-3">
      <div className="h2">{title}</div>
      <div>
        <div className="label">Your answers / instructions (agents read these first)</div>
        {responses.length ? (
          <ul className="space-y-2 text-sm">
            {responses.map((r: any) => (
              <li key={r.id} className="rounded border border-slate-200 p-2">
                <div><b>{DECISIONS[r.decision as Decision] ?? r.decision}</b> <span className="text-slate-500">· {et(r.created_at)}</span></div>
                {r.review_items?.headline ? <div className="text-xs text-slate-500">About: {r.review_items.headline}</div> : null}
                {r.message ? <div className="whitespace-pre-wrap">{r.message}</div> : null}
                <div className="text-xs text-slate-600">
                  {r.agent_result ? <>Agents: {r.agent_result} ({et(r.agent_result_at)})</> : r.forward_status === "sent" ? "Sent to the agents" : r.forward_status ? `Not sent to agents: ${r.forward_status}` : ""}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">None yet.</p>}
      </div>
      <div>
        <div className="label">Documents</div>
        {documents.length || applications.length ? (
          <ul className="space-y-1 text-sm">
            {documents.map((d: any) => (
              <li key={d.id}>
                <b>{DOC_KIND_LABEL[d.kind] ?? d.kind}</b>{d.title ? ` — ${d.title}` : ""} <span className="text-slate-500">({et(d.updated_at)})</span>
                {d.url ? <> · <a className="link" href={d.url} target="_blank" rel="noreferrer">Open</a></> : null}
                {d.summary ? <div className="whitespace-pre-wrap text-xs text-slate-600">{String(d.summary).slice(0, 1200)}</div> : null}
              </li>
            ))}
            {applications.map((a: any) => (
              <li key={a.id}>
                <b>Rental application</b> — {a.provider ?? ""} {a.status ?? ""} {a.unit_text ? `· ${a.unit_text}` : ""} <span className="text-slate-500">({et(a.submitted_at)})</span>
                {a.report_url ? <> · <a className="link" href={a.report_url} target="_blank" rel="noreferrer">Open</a></> : null}
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">No documents filed yet.</p>}
      </div>
    </div>
  );
}
