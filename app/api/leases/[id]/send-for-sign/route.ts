/**
 * POST /api/leases/[id]/send-for-sign
 * Downloads the stored draft PDF and sends it via DocuSeal for e-signature.
 * Called by the LeaseEditorClient after the PDF has been generated and stored.
 */
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { sendLeaseEsignFromPdf } from "@/lib/docuseal";
import { requireStaffApi } from "@/lib/auth";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: leaseId } = await params;

    // Verify authenticated user
    const authResult = await requireStaffApi();
    if ("denied" in authResult) return authResult.denied;
    const actor = authResult.user.email ?? authResult.user.id;

    // Get tenant name for the PDF document name
    const { data: lease } = await supabaseAdmin()
      .from("leases")
      .select("lease_tenants(is_primary, tenants(first_name, last_name))")
      .eq("id", leaseId)
      .single();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const lts: any[] = (lease as any)?.lease_tenants ?? [];
    const primary = lts.find((lt: { is_primary: boolean }) => lt.is_primary)?.tenants ?? lts[0]?.tenants;
    const tenantName = primary
      ? `${primary.first_name ?? ""} ${primary.last_name ?? ""}`.trim()
      : "Tenant";
    const pdfName = `${tenantName} — Lease Agreement`;

    // Download draft PDF from Supabase storage
    const draftPath = `${leaseId}/draft-lease.pdf`;
    const { data: blob, error: dlErr } = await supabaseAdmin()
      .storage
      .from("lease-documents")
      .download(draftPath);

    if (dlErr || !blob) {
      return NextResponse.json(
        { error: `Draft PDF not found: ${dlErr?.message ?? "file missing"}` },
        { status: 404 }
      );
    }

    const pdfBuffer = Buffer.from(await blob.arrayBuffer());

    // Send via DocuSeal
    const result = await sendLeaseEsignFromPdf(leaseId, pdfBuffer, pdfName, actor);

    if (result.ok) {
      // Remove draft after successful send
      await supabaseAdmin()
        .storage
        .from("lease-documents")
        .remove([draftPath]);
    }

    const summary = result.ok
      ? `Sent to: ${result.sent.join(", ")}`
      : result.errors.join("; ") || "Nothing was sent";

    return NextResponse.json({
      success: result.ok,
      summary,
      sent: result.sent,
      skipped: result.skipped,
      errors: result.errors,
    });
  } catch (err) {
    console.error("send-for-sign error:", err);
    return NextResponse.json(
      { error: "Failed to send for signature", details: String(err) },
      { status: 500 }
    );
  }
}
