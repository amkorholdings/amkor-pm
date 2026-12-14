import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import Anthropic from "@anthropic-ai/sdk";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { paths }: { paths: string[] } = body;

    if (!paths || paths.length === 0) {
      return NextResponse.json({ error: "paths are required" }, { status: 400 });
    }

    const sb = supabaseAdmin();

    // ── 1. Download each selected PDF ────────────────────────────────────────
    const pdfBuffers: Buffer[] = [];
    const downloadErrors: string[] = [];

    for (const path of paths) {
      const { data, error } = await sb.storage
        .from("lease-documents")
        .download(path);
      if (error || !data) {
        downloadErrors.push(`${path}: ${error?.message ?? "not found"}`);
        continue;
      }
      const arrayBuffer = await data.arrayBuffer();
      pdfBuffers.push(Buffer.from(arrayBuffer));
    }

    if (pdfBuffers.length === 0) {
      return NextResponse.json({ error: `All downloads failed: ${downloadErrors.join("; ")}` }, { status: 500 });
    }

    // ── 2. Merge PDFs using pdf-lib ───────────────────────────────────────────
    const { PDFDocument } = await import("pdf-lib");
    const mergedPdf = await PDFDocument.create();

    for (const buf of pdfBuffers) {
      try {
        const srcDoc = await PDFDocument.load(buf, { ignoreEncryption: true });
        const pages = await mergedPdf.copyPages(srcDoc, srcDoc.getPageIndices());
        pages.forEach((p) => mergedPdf.addPage(p));
      } catch (e) {
        console.warn("Could not merge PDF:", e);
      }
    }

    const mergedBytes = await mergedPdf.save();
    const mergedBuffer = Buffer.from(mergedBytes);

    // Upload merged PDF to Supabase storage
    const mergedPath = `buildium-imports/merged-${Date.now()}.pdf`;
    const { error: uploadErr } = await sb.storage
      .from("lease-documents")
      .upload(mergedPath, mergedBuffer, {
        contentType: "application/pdf",
        upsert: true,
      });

    let mergedUrl: string | null = null;
    if (!uploadErr) {
      const { data: signedData } = await sb.storage
        .from("lease-documents")
        .createSignedUrl(mergedPath, 3600);
      mergedUrl = signedData?.signedUrl ?? null;
    }

    // ── 3. Extract text from first PDF for AI analysis ───────────────────────
    // Use Anthropic to extract lease fields from the merged PDF
    let extractedFields: Record<string, string> = {};

    try {
      const anthropic = new Anthropic();

      // Convert first (largest) PDF to base64 for Claude
      const primaryBuf = pdfBuffers[0];
      const base64Pdf = primaryBuf.toString("base64");

      const response = await anthropic.messages.create({
        model: "claude-sonnet-5-5",
        max_tokens: 8000,
        ...({ thinking: { type: "between_tools" }, output_config: { effort: "low" } } as any),
        messages: [
          {
            role: "user",
            content: [
              {
                type: "document",
                source: {
                  type: "base64",
                  media_type: "application/pdf",
                  data: base64Pdf,
                },
              },
              {
                type: "text",
                text: `Extract lease fields from this document. Return ONLY a valid JSON object with these exact keys (use empty string "" if not found):

{
  "tenant1": "primary tenant full name",
  "tenant2": "co-signer 1 full name",
  "tenant3": "co-signer 2 full name",
  "premises": "full property address",
  "term_begin": "lease start date MM/DD/YYYY",
  "term_end": "lease end date MM/DD/YYYY",
  "first_payment": "first rent payment date MM/DD/YYYY",
  "void_date": "deposit check void date",
  "monthly_rent": "monthly rent amount e.g. $850.00",
  "security_deposit": "security deposit amount e.g. $850.00",
  "movein_total": "total move-in due",
  "late_fee_pct": "late fee percentage or amount",
  "returned_check": "returned check fee",
  "water_fee": "water fee per month",
  "deposit_bank": "bank name for deposit",
  "deposit_addr": "bank address",
  "landlord": "landlord entity name",
  "agent": "managing agent name",
  "agent_addr": "agent address",
  "agent_phone": "agent phone number",
  "agent_email": "agent email"
}

Return ONLY the JSON, no explanation.`,
              },
            ],
          },
        ],
      });

      const text = response.content.map((c: any) => (c.type === "text" ? c.text : "")).join("");
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        extractedFields = JSON.parse(jsonMatch[0]);
      }
    } catch (aiErr) {
      console.warn("AI extraction failed:", aiErr);
      // Continue without AI fields — merge still works
    }

    return NextResponse.json({
      mergedUrl,
      fields: extractedFields,
      docCount: pdfBuffers.length,
      errors: downloadErrors.length > 0 ? downloadErrors : undefined,
    });
  } catch (err) {
    console.error("buildium-documents/import error:", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
