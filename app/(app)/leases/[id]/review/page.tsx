import Link from "next/link";
import { redirect } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { docusealConfigured, loadLeaseEsignData } from "@/lib/docuseal";
import { sendEsignForm } from "../../../esign-actions";

/* eslint-disable @typescript-eslint/no-explicit-any */

export default async function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireStaff();

  const db = supabaseAdmin();
  const configured = docusealConfigured();

  const { data: lease, error } = await db.from("leases")
    .select("id, status, esign_status")
    .eq("id", id).single();
  if (error || !lease) redirect(`/leases/${id}?error=${encodeURIComponent("Lease not found")}`);
  if (!["draft", "active"].includes(lease.status)) redirect(`/leases/${id}?error=${encodeURIComponent("Only draft or active leases can be sent")}`);
  if (!configured) redirect(`/leases/${id}?error=${encodeURIComponent("DocuSeal not configured")}`);

  let esignData: Awaited<ReturnType<typeof loadLeaseEsignData>>;
  try { esignData = await loadLeaseEsignData(id); }
  catch (e) { redirect(`/leases/${id}?error=${encodeURIComponent((e as Error).message)}`); }

  const { data: tpls } = await db.from("esign_templates")
    .select("id, key, name, docuseal_template_id, applies_when")
    .eq("active", true).not("docuseal_template_id", "is", null).order("sort_order");

  const { data: existing } = await db.from("esign_requests")
    .select("template_id, status").eq("lease_id", id)
    .in("status", ["sent", "viewed", "partially_signed", "completed"]);
  const have = new Set((existing ?? []).map((e: any) => e.template_id));

  const willSend = (tpls ?? []).filter((t: any) => {
    if (have.has(t.id)) return false;
    switch (t.applies_when) {
      case "always": return true;
      case "home_lease": return !esignData.isLot;
      case "lot_lease": return esignData.isLot;
      case "has_pet": return esignData.hasPet;
      default: return false;
    }
  });

  const alreadySent = (tpls ?? []).filter((t: any) => have.has(t.id));
  const tenants = esignData.tenants;

  return (
    <div className="container max-w-3xl py-8 space-y-6">
      <Link href={`/leases/${id}`} className="link text-sm">← Back to lease</Link>
      <h1 className="h1">Review before sending</h1>

      {willSend.length === 0 ? (
        <div className="card">
          <p className="text-slate-600">Nothing new to send — all applicable documents are already sent or signed.</p>
          <Link href={`/leases/${id}`} className="link mt-3 inline-block">← Back to lease</Link>
        </div>
      ) : (
        <>
          <div className="card space-y-4">
            <h2 className="h2 mb-0">Documents to be sent</h2>
            <ul className="divide-y divide-slate-100">
              {willSend.map((t: any) => (
                <li key={t.id} className="py-2 flex items-center justify-between">
                  <span className="font-medium text-sm">{t.name}</span>
                  {t.docuseal_template_id && (
                    <a
                      href={`https://docuseal.com/templates/${t.docuseal_template_id}/edit`}
                      target="_blank" rel="noreferrer" className="link text-xs"
                    >
                      Preview in DocuSeal ↗
                    </a>
                  )}
                </li>
              ))}
            </ul>
            {alreadySent.length > 0 && (
              <p className="text-xs text-slate-500">
                Already sent (will be skipped): {(alreadySent as any[]).map((t) => t.name).join(", ")}
              </p>
            )}
          </div>

          <div className="card space-y-4">
            <h2 className="h2 mb-0">Recipients</h2>
            <ul className="space-y-1">
              {tenants.map((t) => (
                <li key={t.id} className="text-sm">
                  <span className="font-medium">{t.name}</span>
                  {t.email && <span className="text-slate-500"> · {t.email}</span>}
                  {t.phone && <span className="text-slate-500"> · {t.phone}</span>}
                  {!t.email && !t.phone && (
                    <span className="ml-2 text-red-600 text-xs">No email or phone on file</span>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-2">
            <form action={sendEsignForm}>
              <input type="hidden" name="lease_id" value={id} />
              <button className="btn">Email / Text to Sign</button>
            </form>
            <Link href={`/leases/${id}`} className="btn-ghost">Cancel</Link>
          </div>
          <p className="text-xs text-slate-500">
            Sends the documents above to your tenants for e-signature via DocuSeal. Documents already sent or signed are always skipped automatically.
          </p>
        </>
      )}
    </div>
  );
  }
