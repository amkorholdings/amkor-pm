import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { moveInCharges, moveInTotal, type Terms } from "@/lib/move-in";
import { Field, Flash } from "@/components/ui";
import { Timeline, when, type Comm } from "@/components/comms";
import { fmtPhone, needsReview, PmBadge, prospectName, ReviewBadge } from "@/components/prospect-list";
import { addProspectNote, generateLeaseFromProspect, markProspectReviewed, saveProspectTerms, setProspectStatus } from "../../../actions";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
const yn = (b: boolean | null | undefined) => (b ? "Yes" : "No");
const dt = (iso: string | null | undefined) => (iso ? when(iso) : "—");

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="label mb-0">{label}</div>
      <div className="text-sm text-slate-900">{children === null || children === undefined || children === "" ? <span className="text-slate-400">—</span> : children}</div>
    </div>
  );
}
function Block({ title, text }: { title: string; text: string | null | undefined }) {
  if (!text) return null;
  return <div className="card"><div className="h2">{title}</div><p className="whitespace-pre-wrap text-sm text-slate-800">{text}</p></div>;
}

export default async function ProspectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { sb } = await requireStaff();
  const { data: p } = await sb.from("prospects").select("*").eq("id", id).maybeSingle();
  if (!p) notFound();

  const keys = [p.phone, p.email].filter(Boolean) as string[];
  const terms = (p.terms ?? {}) as Record<string, any>;
  const [{ data: comms }, { data: units }] = await Promise.all([
    keys.length ? sb.from("communications").select("*").in("thread_key", keys).order("occurred_at", { ascending: false }).limit(50) : Promise.resolve({ data: [] as Comm[] }),
    sb.from("units").select("id, unit_number, status, market_rent, properties(name)").order("unit_number"),
  ]);
  const chosen = terms.unit_id ?? p.unit_id ?? null;
  const unitOpts = ((units ?? []) as any[]).filter((u) => ["vacant", "rehab"].includes(u.status) || u.id === chosen)
    .sort((a, b) => `${a.properties?.name} ${a.unit_number}`.localeCompare(`${b.properties?.name} ${b.unit_number}`, undefined, { numeric: true }));

  const hasTerms = Number(terms.rent) > 0 && !!terms.move_in_date;
  let lines: ReturnType<typeof moveInCharges> = []; let total = 0;
  if (hasTerms) {
    const t: Terms = { rent: Number(terms.rent), deposit: terms.deposit ?? null, move_in_date: String(terms.move_in_date), pet_fee: terms.pet_fee ?? null, pet_rent: terms.pet_rent ?? null, prepaid_months: terms.prepaid_months ?? null, lot_rent: terms.lot_rent ?? null };
    try { lines = moveInCharges(t); total = moveInTotal(t); } catch { lines = []; }
  }
  const canGenerate = p.pm_status === "approved" && !!terms.unit_id && Number(terms.rent) > 0 && !!terms.move_in_date && !p.lease_id;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/leasing/prospects" className="link text-sm">← Prospects</Link>{" "}
        <Link href="/leasing/applicants" className="link text-sm">· Applicants</Link>
        <h1 className="h1">
          {prospectName(p)} {needsReview(p) && <ReviewBadge />} <PmBadge value={p.pm_status} />
        </h1>
        <div className="text-sm text-slate-500">Stage: {p.lead_stage ?? "—"}{p.status ? ` · ${p.status}` : ""}{p.lead_score != null ? ` · score ${p.lead_score}` : ""}</div>
      </div>
      <Flash error={sp.error} message={sp.message} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="space-y-6">
          <Block title="Conversation summary" text={p.conversation_summary} />
          <Block title="Agent notes" text={p.ai_notes} />
          <Block title="Next action" text={p.next_action} />
          {p.human_review_required && <Block title="Review reason" text={p.review_reason ?? "Flagged for review."} />}
          {p.decline_reason && <Block title="Decline reason" text={p.decline_reason} />}

          <div className="card">
            <div className="h2">Details</div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Fact label="Phone">{fmtPhone(p.phone)}</Fact>
              <Fact label="Email">{p.email}</Fact>
              <Fact label="Monthly income">{p.monthly_household_income != null ? money(p.monthly_household_income) : null}</Fact>
              <Fact label="Rent budget">{p.monthly_rent_budget}</Fact>
              <Fact label="Desired home">{p.desired_unit}</Fact>
              <Fact label="Desired locations">{p.desired_locations}</Fact>
              <Fact label="Move-in desired">{p.move_in_desired}</Fact>
              <Fact label="Income verification">{p.income_verification?.replaceAll("_", " ")}</Fact>
              <Fact label="Bank statements">{`Received: ${yn(p.bank_statements_received)} · Verified: ${yn(p.bank_statements_verified)}`}</Fact>
              <Fact label="Documents complete">{yn(p.documents_complete)}</Fact>
              <Fact label="Showing">{[p.showing_status?.replaceAll("_", " "), p.showing_datetime ? dt(p.showing_datetime) : null, p.showing_unit].filter(Boolean).join(" · ")}</Fact>
              <Fact label="Verbally qualified">{yn(p.verbally_qualified)}</Fact>
              <Fact label="Has pet">{yn(p.has_pet)}</Fact>
              <Fact label="Preferred language">{p.preferred_language}</Fact>
              <Fact label="Drip">{[p.drip_stage, p.drip_step != null ? `step ${p.drip_step}` : null, p.drip_status].filter(Boolean).join(" · ")}</Fact>
              <Fact label="Follow-up opt-out">{yn(p.followup_opt_out)}</Fact>
              <Fact label="Owner agent">{p.owner}</Fact>
              <Fact label="Last contact">{p.last_contact ? `${dt(p.last_contact)}${p.last_contact_method ? ` (${p.last_contact_method})` : ""}` : null}</Fact>
              <Fact label="Make created">{dt(p.make_created_at)}</Fact>
              <Fact label="Make updated">{dt(p.make_updated_at)}</Fact>
              <Fact label="Synced">{dt(p.synced_at)}</Fact>
              {p.tenant_id && <Fact label="Tenant record"><Link className="link" href={`/tenants/${p.tenant_id}`}>Open tenant</Link></Fact>}
            </div>
            <details className="mt-4">
              <summary className="link cursor-pointer text-sm">Raw record</summary>
              <pre className="mt-2 max-h-96 overflow-auto rounded bg-slate-50 p-3 text-xs">{JSON.stringify(p.data, null, 2)}</pre>
            </details>
          </div>

          <div className="card">
            <div className="h2">Communications</div>
            <Timeline items={(comms ?? []) as Comm[]} showPerson={false} empty="No texts, calls or emails found for this phone or email yet." />
          </div>
        </div>

        <div className="space-y-6">
          <div className="card space-y-3">
            <div className="h2">Property manager</div>
            <form action={setProspectStatus} className="space-y-3">
              <input type="hidden" name="id" value={p.id} />
              <Field label="Decision">
                <select name="pm_status" className="input" defaultValue={p.pm_status ?? ""}>
                  <option value="">(none)</option><option value="approved">Approved</option><option value="declined">Declined</option><option value="on_hold">On hold</option>
                </select>
              </Field>
              <Field label="Notes"><textarea name="pm_notes" rows={5} className="input" defaultValue={p.pm_notes ?? ""} /></Field>
              <button className="btn">Save decision</button>
              {p.pm_status_at && <span className="ml-2 text-xs text-slate-500">Last set {date(p.pm_status_at)}{p.pm_status_by ? ` by ${p.pm_status_by}` : ""}</span>}
            </form>
            {needsReview(p) && (
              <form action={markProspectReviewed}>
                <input type="hidden" name="id" value={p.id} />
                <button className="btn-ghost">Mark reviewed</button>
              </form>
            )}
            {p.reviewed_at && <p className="text-xs text-slate-500">Reviewed {date(p.reviewed_at)}.</p>}
          </div>

          <div className="card space-y-3">
            <div className="h2">Move-in terms</div>
            <form action={saveProspectTerms} className="grid grid-cols-2 gap-3">
              <input type="hidden" name="id" value={p.id} />
              <Field label="Unit" className="col-span-2">
                <select name="unit_id" className="input" defaultValue={chosen ?? ""}>
                  <option value="">— choose a home —</option>
                  {unitOpts.map((u) => <option key={u.id} value={u.id}>{u.properties?.name} — {u.unit_number}{u.market_rent ? ` (${money(u.market_rent)})` : ""}</option>)}
                </select>
              </Field>
              <Field label="Rent"><input name="rent" type="number" step="0.01" min="0" className="input" defaultValue={terms.rent ?? ""} placeholder="market rent" /></Field>
              <Field label="Deposit"><input name="deposit" type="number" step="0.01" min="0" className="input" defaultValue={terms.deposit ?? ""} placeholder="2 × rent" /></Field>
              <Field label="Move-in date"><input name="move_in_date" type="date" className="input" defaultValue={terms.move_in_date ?? ""} /></Field>
              <Field label="Term (months)"><input name="term_months" type="number" min={1} className="input" defaultValue={terms.term_months ?? 12} /></Field>
              <Field label="Rent billed">
                <select name="rent_frequency" className="input" defaultValue={terms.rent_frequency ?? "monthly"}>
                  <option value="monthly">Monthly</option><option value="weekly">Weekly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option>
                </select>
              </Field>
              <Field label="Prepaid months"><input name="prepaid_months" type="number" min={0} className="input" defaultValue={terms.prepaid_months ?? ""} /></Field>
              <Field label="Pet fee"><input name="pet_fee" type="number" step="0.01" min="0" className="input" defaultValue={terms.pet_fee ?? ""} /></Field>
              <Field label="Pet rent"><input name="pet_rent" type="number" step="0.01" min="0" className="input" defaultValue={terms.pet_rent ?? ""} /></Field>
              <Field label="Lot rent (lot / buyer tenants)" className="col-span-2"><input name="lot_rent" type="number" step="0.01" min="0" className="input" defaultValue={terms.lot_rent ?? ""} /></Field>
              <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" name="assistance" defaultChecked={!!terms.assistance} /> Housing assistance / voucher</label>
              <Field label="Assistance agency" className="col-span-2"><input name="assistance_agency" className="input" defaultValue={terms.assistance_agency ?? ""} /></Field>
              <Field label="Notes" className="col-span-2"><textarea name="notes" rows={2} className="input" defaultValue={terms.notes ?? ""} /></Field>
              <div className="col-span-2"><button className="btn">Save terms</button>{p.terms_agreed_at && <span className="ml-2 text-xs text-slate-500">Saved {date(p.terms_agreed_at)}</span>}</div>
            </form>
            {hasTerms && lines.length > 0 && (
              <div>
                <div className="label">Due at move-in</div>
                <table className="table">
                  <tbody>
                    {lines.map((l, i) => <tr key={i}><td>{l.description}</td><td className="text-right">{money(l.amount)}</td></tr>)}
                    <tr><td className="font-semibold">Total due at move-in</td><td className="text-right font-semibold">{money(total)}</td></tr>
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="card space-y-3">
            <div className="h2">Generate lease</div>
            {p.lease_id ? (
              <p className="text-sm">Lease created. <Link className="link" href={`/leases/${p.lease_id}`}>Open the lease</Link></p>
            ) : (
              <form action={generateLeaseFromProspect} className="space-y-2">
                <input type="hidden" name="prospect_id" value={p.id} />
                <button className="btn" disabled={!canGenerate}>Generate lease</button>
                {!canGenerate && <p className="text-xs text-slate-500">Needs: decision set to Approved, and saved terms with a unit, rent and move-in date.</p>}
                {canGenerate && <p className="text-xs text-slate-500">Creates the tenant, a draft lease and the move-in charges.</p>}
              </form>
            )}
          </div>

          <div className="card space-y-3">
            <div className="h2">Notes</div>
            <form action={addProspectNote} className="space-y-2">
              <input type="hidden" name="id" value={p.id} />
              <textarea name="note" rows={2} className="input" placeholder="Add a note (date and your name are added)" required />
              <button className="btn-ghost">Add note</button>
            </form>
            <p className="text-xs text-slate-500">Notes are added to the top of the property manager notes above.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
