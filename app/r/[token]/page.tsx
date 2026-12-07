import { notFound } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { APP, DECISIONS, et, fmtPhone, personFile } from "@/lib/review";
import { PersonFilePanel } from "@/components/review-file";
import { submitReview } from "../actions";

export const dynamic = "force-dynamic";
/* eslint-disable @typescript-eslint/no-explicit-any */

function Fact({ label, value }: { label: string; value: unknown }) {
  if (value === null || value === undefined || value === "") return null;
  return <div><div className="label mb-0">{label}</div><div className="whitespace-pre-wrap text-sm">{String(value)}</div></div>;
}

export default async function ReviewItemPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { token } = await params;
  const sp = await searchParams;
  const db = supabaseAdmin();
  const { data: item } = await db.from("review_items").select("*").eq("token", token).maybeSingle();
  if (!item) notFound();
  const expired = new Date(item.expires_at).getTime() < Date.now();
  if (expired) {
    return <div className="card"><div className="h1">This link has expired</div><p className="text-sm">Links last 7 days. {item.subject_name}&apos;s file is still in AmkorPM.</p>
      {item.prospect_id ? <a className="link" href={`${APP}/leasing/prospects/${item.prospect_id}`}>Open in AmkorPM</a> : null}</div>;
  }
  const isNew = !item.seen_at && item.status === "open";
  if (!item.seen_at) await db.from("review_items").update({ seen_at: new Date().toISOString() }).eq("id", item.id);

  const [{ data: p }, { data: t }, file] = await Promise.all([
    item.prospect_id ? db.from("prospects").select("*").eq("id", item.prospect_id).maybeSingle() : Promise.resolve({ data: null as any }),
    item.tenant_id ? db.from("tenants").select("id, first_name, last_name, phone, email, notes").eq("id", item.tenant_id).maybeSingle() : Promise.resolve({ data: null as any }),
    personFile(db, { phone: item.phone, prospect_id: item.prospect_id, tenant_id: item.tenant_id }),
  ]);
  const money = (n: unknown) => (n === null || n === undefined || n === "" ? null : `$${Number(n).toLocaleString("en-US")}/mo`);

  return (
    <>
      {sp.message ? <div className="card border-green-300 bg-green-50 text-sm text-green-900">{sp.message}</div> : null}
      {sp.error ? <div className="card border-red-300 bg-red-50 text-sm text-red-900">{sp.error}</div> : null}

      <div className={`card space-y-2 ${isNew ? "border-amber-400 bg-amber-50" : ""}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="h1 mb-0">{item.subject_name ?? "Review"}</div>
          {isNew ? <span className="badge bg-amber-200 text-amber-900">NEW</span> : item.status === "answered" ? <span className="badge">Answered {et(item.responded_at)}</span> : null}
        </div>
        <div className="text-sm text-slate-600">
          {item.kind === "tenant" ? "Tenant" : "Applicant"}
          {item.phone_key ? <> · <a className="link" href={`tel:${item.phone}`}>{fmtPhone(item.phone_key)}</a></> : null}
          {item.email ? <> · {item.email}</> : null}
        </div>
        <div className="text-base font-medium">{item.headline}</div>
        {item.detail ? <div className="whitespace-pre-wrap text-sm">{item.detail}</div> : null}
      </div>

      <form action={submitReview} className="card space-y-3">
        <input type="hidden" name="token" value={token} />
        {sp.from ? <input type="hidden" name="next" value={sp.from} /> : null}
        <div className="h2">Your answer</div>
        <textarea name="message" rows={4} className="input w-full" placeholder="Instructions for the agents (optional with Approve / Decline / Need more info). Example: Approve, send him the lease for Cedar #10, move-in Jan 30." />
        <div className="grid grid-cols-2 gap-2">
          <button className="btn" name="decision" value="approve">{DECISIONS.approve}</button>
          <button className="btn btn-danger" name="decision" value="decline">{DECISIONS.decline}</button>
          <button className="btn btn-ghost" name="decision" value="more_info">{DECISIONS.more_info}</button>
          <button className="btn btn-ghost" name="decision" value="note">Send instruction</button>
        </div>
        <p className="text-xs text-slate-500">Saved on their file right away and sent to the agents to act on. Link good until {et(item.expires_at)}.</p>
      </form>

      {p ? (
        <div className="card grid grid-cols-2 gap-3">
          <div className="col-span-2 h2">Applicant file</div>
          <Fact label="Stage" value={p.lead_stage} />
          <Fact label="Income verification" value={p.income_verification} />
          <Fact label="Monthly household income" value={money(p.monthly_household_income)} />
          <Fact label="Home they want" value={p.desired_unit} />
          <Fact label="Move-in" value={p.move_in_desired} />
          <Fact label="Showing" value={[p.showing_status, p.showing_datetime ? et(p.showing_datetime) : null, p.showing_unit].filter(Boolean).join(" · ")} />
          <Fact label="Your status" value={p.pm_status} />
          <Fact label="Review reason" value={p.review_reason} />
          <div className="col-span-2"><Fact label="Next step" value={p.next_action} /></div>
          <div className="col-span-2"><Fact label="Summary" value={p.conversation_summary} /></div>
          <div className="col-span-2"><Fact label="Agent notes" value={p.ai_notes} /></div>
          <div className="col-span-2"><Fact label="Your notes" value={p.pm_notes} /></div>
          <div className="col-span-2"><a className="link text-sm" href={`${APP}/leasing/prospects/${p.id}`}>Open full file in AmkorPM</a></div>
        </div>
      ) : null}
      {t ? (
        <div className="card space-y-1">
          <div className="h2">Tenant</div>
          <div className="text-sm">{t.first_name} {t.last_name} · {t.phone} · {t.email}</div>
          {t.notes ? <div className="whitespace-pre-wrap text-sm">{t.notes}</div> : null}
          <a className="link text-sm" href={`${APP}/tenants/${t.id}`}>Open full file in AmkorPM</a>
        </div>
      ) : null}
      <PersonFilePanel file={file} />
    </>
  );
}
