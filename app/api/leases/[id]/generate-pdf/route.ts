import { NextRequest, NextResponse } from "next/server";
import { renderToBuffer } from "@react-pdf/renderer";
import React from "react";
import { NCLeaseDocument, NCLeaseData } from "@/lib/nc-lease-pdf";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: leaseId } = await params;
    const body = await req.json();
    const leaseData: NCLeaseData = body.leaseData;

    if (!leaseData) {
      return NextResponse.json({ error: "leaseData is required" }, { status: 400 });
    }

    // Generate PDF buffer using React-PDF
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const element = React.createElement(NCLeaseDocument, { data: leaseData }) as any;
    const pdfBuffer = await renderToBuffer(element);

    // Upload to Supabase storage
    const sb = supabaseAdmin();
    const fileName = `${leaseId}/draft-lease.pdf`;

    const { error: uploadError } = await sb.storage
      .from("lease-documents")
      .upload(fileName, pdfBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      return NextResponse.json(
        { error: "Failed to upload PDF to storage", details: uploadError.message },
        { status: 500 }
      );
    }

    // Get signed URL for the uploaded file (1 hour)
    const { data: signedData, error: signError } = await sb.storage
      .from("lease-documents")
      .createSignedUrl(fileName, 3600);

    if (signError || !signedData?.signedUrl) {
      return NextResponse.json({ error: "PDF generated and saved, but could not create preview URL" }, { status: 200 });
    }

    return NextResponse.json({
      success: true,
      signedUrl: signedData.signedUrl,
      path: fileName,
    });
  } catch (err) {
    console.error("PDF generation error:", err);
    return NextResponse.json(
      { error: "PDF generation failed", details: String(err) },
      { status: 500 }
    );
  }
}
