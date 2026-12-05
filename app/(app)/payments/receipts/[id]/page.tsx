import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { money, date, fullName, today } from "@/lib/format";
import { Flash } from "@/components/ui";
import { signedUrl } from "@/lib/documents";
import { postReceiptAsRead, postReceiptCorrected, rejectReceiptAction, rereadReceipt } from "../actions";
import { receiptLabel, receiptTone } from "../status";

type R = {
  id: string; status: string; claimed_amount: number | null; claimed_date: string | null; extracted: Record<string, unknown>;
  extracted_amount: number | null; extracted_date: string | null; extracted_account_last4: string | null; extracted_institution: string | null;
  confidence: number | null; read_error: string | null; payment_id: string | null; created_at: string; unit_id: string | null;
  tenants: { id: string; first_name: string; last_name: string } | null;
  units: { unit_number: string; properties: { name: string } } | null;
  lease_documents: { storage_path: string | null; mime: string | null } | null;
  payments: { id: string; lease_id: string; amount: number; payment_date: string; method: string; notes: string | null; voided_at: string | null } | null;
  bank_transactions: { posted_date: string; amount: number; description: string | null } | null;
};

export default async function ReceiptPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; message?: string }> }) {
  const { id } = await params;
  const { error, message } = await searchParams;
  const { sb } = await requireStaff();
  const { data: r } = await sb.from("deposit_receipts")
    .select("*, tenants(id, first_name, last_name), units(unit_number, properties(name)), lease_documents(storage_path, mime), payments(id, lease_id, amount, payment_date, method, notes, voided_at), bank_transactions(posted_date, amount, description)")
    .eq("id", id).returns<R[]>().maybeSingle();
  if (!r) notFound();
  const path = r.lease_documents?.storage_path ?? null;
  const url = path ? await signedUrl("lease-documents", path, 900) : null;
  const isPdf = (r.lease_documents?.mime ?? path ?? "").toLowerCase().includes("pdf");
  const open = !r.payment_id && !["rejected", "verified"].includes(r.status);
  return (
    <div className="space-y-4">
      <Link href="/payments/receipts" className="link text-sm">← Deposit receipts</Link>
      <h1 className="h1">Deposit receipt{r.tenants ? ` — ${fullName(r.tenants)}` : ""}</h1>
      <Flash error={error} message={message} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className={`badge ${receiptTone[r.status] ?? ""}`}>{receiptLabel(r.status)}</span>
        {r.tenants && <Link className="link" href={`/tenants/${r.tenants.id}`}>Tenant</Link>}
        {r.units && <span>{r.units.properties.name} #{r.units.unit_number}</span>}
        <span className="text-slate-500">Uploaded {date(r.created_at)}</span>
      </div>
      {r.read_error && <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{r.read_error}</div>}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="card space-y-2">
          <div className="h2">Receipt</div>
          {url ? (isPdf
            ? <iframe src={url} title="Deposit receipt" className="h-[32rem] w-full rounded-lg border border-slate-200" />
            // eslint-disable-next-line @next/next/no-img-element
            : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt="Deposit receipt" className="max-h-[32rem] w-full rounded-lg border border-slate-200 object-contain" /></a>)
            : <div className="text-sm text-slate-500">The file is missing.</div>}
          {url && <a className="link text-sm" href={url} target="_blank" rel="noreferrer">Open in a new tab</a>}
        </div>
        <div className="space-y-4">
          <div className="card space-y-2">
            <div className="h2">What was read</div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-slate-500">Tenant entered</dt><dd>{r.claimed_amount != null ? money(r.claimed_amount) : "—"} on {date(r.claimed_date)}</dd>
              <dt className="text-slate-500">Receipt reads</dt><dd>{r.extracted_amount != null ? money(r.extracted_amount) : "—"} on {date(r.extracted_date)}</dd>
              <dt className="text-slate-500">Institution</dt><dd>{r.extracted_institution ?? "—"}</dd>
              <dt className="text-slate-500">Account ends in</dt><dd className="font-mono">{r.extracted_account_last4 ?? "—"}</dd>
              <dt className="text-slate-500">Confidence</dt><dd>{r.confidence != null ? `${Math.round(Number(r.confidence) * 100)}%` : "—"}</dd>
              {r.payments && <><dt className="text-slate-500">Payment</dt><dd><Link className="link" href={`/leases/${r.payments.lease_id}`}>{money(r.payments.amount)} on {date(r.payments.payment_date)}</Link> ({r.payments.method.replace("_", " ")}){r.payments.voided_at ? " — voided" : ""}</dd></>}
              {r.bank_transactions && <><dt className="text-slate-500">Bank match</dt><dd>{money(r.bank_transactions.amount)} posted {date(r.bank_transactions.posted_date)}{r.bank_transactions.description ? ` · ${r.bank_transactions.description}` : ""}</dd></>}
            </dl>
            <details className="text-xs">
              <summary className="cursor-pointer text-slate-500">Extracted JSON</summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-slate-50 p-3">{JSON.stringify(r.extracted ?? {}, null, 2)}</pre>
            </details>
          </div>

          {open && (
            <div className="card space-y-4">
              <div className="h2">Decide</div>
              {r.extracted_amount != null && (
                <form action={postReceiptAsRead}>
                  <input type="hidden" name="id" value={r.id} />
                  <button className="btn">Post as read ({money(r.extracted_amount)})</button>
                </form>
              )}
              <form action={postReceiptCorrected} className="grid gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3">
                <input type="hidden" name="id" value={r.id} />
                <div><label className="label">Amount</label><input name="amount" type="number" step="0.01" min="0.01" className="input" defaultValue={r.extracted_amount ?? r.claimed_amount ?? ""} required /></div>
                <div><label className="label">Date</label><input name="payment_date" type="date" max={today()} className="input" defaultValue={r.extracted_date ?? r.claimed_date ?? ""} required /></div>
                <div><label className="label">Method</label>
                  <select name="method" className="input"><option value="cash">Cash</option><option value="money_order">Money order</option><option value="check">Check</option></select>
                </div>
                <div className="sm:col-span-3"><button className="btn-ghost">Post with corrected amount / date</button></div>
              </form>
              <form action={rereadReceipt} className="border-t border-slate-100 pt-3">
                <input type="hidden" name="id" value={r.id} />
                <button className="btn-ghost">Re-read</button>
              </form>
              <form action={rejectReceiptAction} className="space-y-2 border-t border-slate-100 pt-3">
                <input type="hidden" name="id" value={r.id} />
                <label className="label">Reject (adds a note to the tenant&apos;s timeline)</label>
                <input name="reason" className="input" placeholder="Why? e.g. photo is of a different account" required />
                <button className="btn-ghost text-red-700">Reject</button>
              </form>
            </div>
          )}
          {r.payment_id && r.status !== "verified" && (
            <div className="card text-sm text-slate-600">
              A payment is posted from this receipt{r.status === "not_found" ? ", but the deposit was not found on the bank statement. It is not voided automatically: check with the credit union, and void the payment on the lease if it is not real." : " and is waiting for the bank feed to confirm it."}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
