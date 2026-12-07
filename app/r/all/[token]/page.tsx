import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { DECISIONS, et, type Decision } from "@/lib/review";

export const dynamic = "force-dynamic";

/** The full list from one daily text. New (unanswered) items stay highlighted until answered. */
export default async function ReviewBatchPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const sp = await searchParams;
  const db = supabaseAdmin();
  const { data: batch } = await db.from("review_batches").select("*").eq("token", token).maybeSingle();
  if (!batch) notFound();
  if (new Date(batch.expires_at).getTime() < Date.now()) return <div className="card"><div className="h1">This list has expired</div><p className="text-sm">Lists last 7 days.</p></div>;
  const { data: items } = await db.from("review_items").select("id, token, subject_name, headline, status, seen_at, responded_at").in("id", batch.item_ids);
  const { data: resps } = await db.from("review_responses").select("review_item_id, decision, message, created_at").in("review_item_id", batch.item_ids).order("created_at", { ascending: false });
  const last = new Map<string, { decision: string; message: string | null }>();
  for (const r of resps ?? []) if (!last.has(r.review_item_id)) last.set(r.review_item_id, r);
  const order = new Map(batch.item_ids.map((id: string, i: number) => [id, i]));
  const list = [...(items ?? [])].sort((a, b) => (a.status === "open" ? 0 : 1) - (b.status === "open" ? 0 : 1) || (order.get(a.id)! as number) - (order.get(b.id)! as number));
  const open = list.filter((i) => i.status === "open").length;
  const from = `/r/all/${token}`;
  return (
    <>
      {sp.message ? <div className="card border-green-300 bg-green-50 text-sm text-green-900">{sp.message}</div> : null}
      <div className="h1">Files waiting on you</div>
      <p className="text-sm text-slate-600">{open} waiting · {list.length - open} answered · from {et(batch.created_at)}</p>
      <ul className="space-y-2">
        {list.map((i) => {
          const r = last.get(i.id);
          const waiting = i.status === "open";
          return (
            <li key={i.id}>
              <a href={`/r/${i.token}?from=${encodeURIComponent(from)}`} className={`card block ${waiting ? (i.seen_at ? "border-amber-300" : "border-amber-400 bg-amber-50") : "opacity-60"}`}>
                <div className="flex justify-between gap-2"><b>{i.subject_name}</b>{waiting ? (!i.seen_at ? <span className="badge bg-amber-200 text-amber-900">NEW</span> : <span className="badge">Waiting</span>) : <span className="badge">Answered</span>}</div>
                <div className="text-sm">{i.headline}</div>
                {r ? <div className="text-xs text-slate-600">You: {DECISIONS[r.decision as Decision] ?? r.decision}{r.message ? ` — ${r.message.slice(0, 120)}` : ""} ({et(i.responded_at)})</div> : null}
              </a>
            </li>
          );
        })}
      </ul>
    </>
  );
}
