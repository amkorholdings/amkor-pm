import { supabaseAdmin } from "@/lib/supabase/admin";
import { signedUrl } from "@/lib/documents";
import { docusealConfigured } from "@/lib/docuseal";
import { sendDraftForSignature, uploadDraftLease } from "../../esign-actions";

/* eslint-disable @typescript-eslint/no-explicit-any */

export async function LeaseDraftReview({ lease }: { lease: any }) {
  const id: string = lease.id;
  const canSend = lease.status === "draft" || lease.status === "active";
  if (!canSend) return null;

  const configured = docusealConfigured();

  // Check if a draft PDF is waiting in storage
  const draftPath = `${id}/draft-lease.pdf`;
  const draftUrl = await signedUrl("lease-documents", draftPath, 1800);

  // Try to get the display name from the storage listing
  let draftDisplayName = "Lease Agreement";
  if (draftUrl) {
    const { data: files } = await supabaseAdmin().storage.from("lease-documents").list(id, { search: "draft-lease.pdf" });
    if (files && files.length > 0) {
      // Use the lease tenant name from the lease object if available
      const tenants = (lease.lease_tenants as any[]) ?? [];
      const primary = tenants.find((lt: any) => lt.is_primary)?.tenants ?? tenants[0]?.tenants;
      if (primary) {
        const name = `${primary.first_name ?? ""} ${primary.last_name ?? ""}`.trim();
        if (name) draftDisplayName = `${name} — Lease Agreement`;
      }
    }
  }

  return (
    <div className="card space-y-4 border-2 border-amber-200 bg-amber-50/40">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="h2 mb-0">Draft Lease Review</div>
          {draftUrl
            ? <span className="badge bg-amber-100 text-amber-800">Draft ready — awaiting your review</span>
            : <span className="badge bg-slate-100 text-slate-600">No draft uploaded yet</span>}
        </div>
        {/* Lease Editor link */}
        <a
          href={`/leases/${id}/editor`}
          className="btn bg-blue-600 text-white hover:bg-blue-700 text-sm"
        >
          ✦ Open Lease Editor
        </a>
      </div>

      {!draftUrl ? (
        /* ── No draft: show upload form ── */
        <div className="space-y-3">
          <p className="text-sm text-slate-600">
            Upload the draft lease PDF here. You&apos;ll be able to review every page before sending it out for signature.
          </p>
          <form action={uploadDraftLease} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="lease_id" value={id} />
            <div>
              <div className="label">Draft lease PDF (max 20 MB)</div>
              <input type="file" name="draft_pdf" accept="application/pdf" required className="input" />
            </div>
            <button className="btn">Upload Draft</button>
          </form>
        </div>
      ) : (
        /* ── Draft exists: show viewer + actions ── */
        <div className="space-y-4">
          {/* PDF viewer */}
          <div className="overflow-hidden rounded-lg border border-amber-200 bg-white shadow-inner" style={{ height: "700px" }}>
            <object
              data={draftUrl}
              type="application/pdf"
              width="100%"
              height="100%"
              aria-label="Draft lease document"
            >
              {/* Fallback for browsers that can't inline PDFs */}
              <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-slate-600">
                <p className="text-sm">Your browser can&apos;t display this PDF inline.</p>
                <a href={draftUrl} target="_blank" rel="noreferrer" className="btn">
                  Open Draft PDF
                </a>
              </div>
            </object>
          </div>

          {/* Actions row */}
          <div className="flex flex-wrap items-center gap-4 border-t border-amber-200 pt-4">
            {/* Primary: Send to Sign */}
            {configured ? (
              <form action={sendDraftForSignature}>
                <input type="hidden" name="lease_id" value={id} />
                <input type="hidden" name="pdf_name" value={draftDisplayName} />
                <button className="btn bg-emerald-600 text-white hover:bg-emerald-700">
                  Send to Sign
                </button>
              </form>
            ) : (
              <div className="text-sm text-amber-800">
                DocuSeal isn&apos;t connected — configure it in{" "}
                <a href="/settings/esign" className="link">Settings → E-signing</a> before sending.
              </div>
            )}

            {/* Secondary: replace draft */}
            <form action={uploadDraftLease} className="flex items-end gap-2">
              <input type="hidden" name="lease_id" value={id} />
              <div>
                <div className="label text-xs">Replace with a new PDF</div>
                <input type="file" name="draft_pdf" accept="application/pdf" required className="input text-sm" />
              </div>
              <button className="btn-ghost">Replace Draft</button>
            </form>

            {/* Open in new tab */}
            <a href={draftUrl} target="_blank" rel="noreferrer" className="btn-ghost text-sm">
              Open in new tab ↗
            </a>
          </div>

          <p className="text-xs text-slate-500">
            Review every page carefully. When everything looks correct, click{" "}
            <strong>Send to Sign</strong> — the PDF will be uploaded to DocuSeal and sent to all signers immediately.
          </p>
        </div>
      )}
    </div>
  );
}
