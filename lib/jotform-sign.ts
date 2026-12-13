import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { audit } from "./audit";

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Returns true if the Make → Jotform Sign webhook is configured. */
export const jotformConfigured = () => !!process.env.MAKE_JOTFORM_SIGN_WEBHOOK;

export type JfSigner = {
  name: string;
  email: string | null;
  phone?: string | null;
  order?: number;
  role?: string;
};

export type JfSignResult = {
  formId: string;
  documentId: string;
  signingLinks: { email: string; link: string }[];
};

export type JfSendLeaseResult = {
  ok: boolean;
  formId?: string;
  documentId?: string;
  requestId?: string;
  error?: string;
};

/** High-level helper: creates a signed URL for the lease draft PDF, posts to the
 *  Make "AmkorOS Jotform Sign Sender" webhook (which uses the existing Jotform
 *  connection in Make — no JOTFORM_API_KEY needed here), then records in esign_requests.
 */
export async function sendLeaseViaJotform(
  leaseId: string,
  signers: JfSigner[],
  actor: string,
): Promise<JfSendLeaseResult> {
  const webhookUrl = process.env.MAKE_JOTFORM_SIGN_WEBHOOK;
  if (!webhookUrl) return { ok: false, error: "MAKE_JOTFORM_SIGN_WEBHOOK is not configured." };

  const db = supabaseAdmin();

  // 1. Auto-void any open esign_requests for this lease
  const { data: open } = await db.from("esign_requests")
    .select("id, provider, docuseal_submission_id")
    .eq("lease_id", leaseId)
    .in("status", ["sent", "viewed", "partially_signed"]);

  for (const r of open ?? []) {
    if (r.provider === "docuseal" && r.docuseal_submission_id) {
      try {
        const key = process.env.DOCUSEAL_API_KEY;
        if (key) {
          await fetch(`${process.env.DOCUSEAL_API_URL ?? "https://api.docuseal.com"}/submissions/${r.docuseal_submission_id}`, {
            method: "DELETE", headers: { "X-Auth-Token": key },
          });
        }
      } catch { /* best effort */ }
    }
    await db.from("esign_requests").update({ status: "voided" }).eq("id", r.id);
  }

  // 2. Create a signed URL for the draft PDF (Make will download it)
  const draftPath = `${leaseId}/draft-lease.pdf`;
  const { data: signedData, error: urlErr } = await db.storage
    .from("lease-documents")
    .createSignedUrl(draftPath, 3600); // 1-hour expiry — enough for Make to download
  if (urlErr || !signedData?.signedUrl) {
    return { ok: false, error: `No draft PDF found — generate and save a lease draft first. (${urlErr?.message ?? "not found"})` };
  }

  // 3. Build a title from lease metadata
  const { data: l } = await db.from("leases")
    .select("units(unit_number, properties(name))")
    .eq("id", leaseId).single();
  const unitNum = (l?.units as any)?.unit_number ?? "";
  const propName = (l?.units as any)?.properties?.name ?? "";
  const title = `Lease Agreement${propName ? ` — ${propName}` : ""}${unitNum ? ` #${unitNum}` : ""}`;

  // 4. POST to Make webhook — Make downloads the PDF and uploads to Jotform Sign
  //    using the existing Jotform connection stored in Make (no API key needed here).
  const signerPayload = signers.map((s) => ({
    name: s.name,
    ...(s.email ? { email: s.email } : {}),
    ...(s.phone ? { phone: s.phone } : {}),
  }));

  let makeResp: any;
  try {
    const r = await fetch(webhookUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pdfUrl: signedData.signedUrl, title, signers: signerPayload }),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`Make webhook ${r.status}: ${text.slice(0, 400)}`);
    makeResp = JSON.parse(text);
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }

  const formId: string = String(makeResp?.formId ?? makeResp?.content?.id ?? "");
  if (!formId) return { ok: false, error: `Jotform Sign: no formId in Make response: ${JSON.stringify(makeResp).slice(0, 200)}` };
  const documentId: string = String(makeResp?.documentId ?? formId);

  // 5. Record in esign_requests
  const signerRecords = signers.map((s, i) => ({
    name: s.name, email: s.email, role: s.role ?? (i === signers.length - 1 ? "Landlord" : "Tenant"),
    status: "pending",
  }));

  const { data: req, error: dbErr } = await db.from("esign_requests").insert({
    lease_id: leaseId,
    provider: "jotform",
    status: "sent",
    external_id: formId,
    signers: signerRecords,
    sent_at: new Date().toISOString(),
  }).select("id").single();

  if (dbErr) return { ok: false, error: `Jotform sent OK but failed to record: ${dbErr.message}` };

  await audit(actor, "esign.jotform_send", "leases", leaseId, {
    formId,
    documentId,
    signers: signers.map((s) => ({ name: s.name, email: s.email })),
  });

  return { ok: true, formId, documentId, requestId: req?.id };
}
