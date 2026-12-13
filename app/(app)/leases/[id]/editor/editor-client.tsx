"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { NCLeaseData } from "@/lib/nc-lease-pdf";
import { useRouter } from "next/navigation";

// ── Buildium Document Types ───────────────────────────────────────────────────

interface BuildiumDoc {
  path: string;
  name: string;
  size: number;
  buildiumId: string;
  tenants: string;
  property: string;
  unit: string;
  state: string;
}

interface BuildiumGroup {
  property: string;
  unit: string;
  tenants: string;
  state: string;
  buildiumId: string;
  docs: BuildiumDoc[];
}

// ── Types ────────────────────────────────────────────────────────────────────

interface Signer {
  name: string;
  email: string;
  role: string;
}

interface Props {
  leaseId: string;
  initialData: NCLeaseData;
  signers: Signer[];
}

interface AiMessage {
  role: "user" | "assistant";
  text: string;
}

// ── Field groups ─────────────────────────────────────────────────────────────

const FIELD_GROUPS = [
  {
    label: "Tenants",
    icon: "👥",
    fields: [
      { key: "tenant1", label: "Primary Tenant" },
      { key: "tenant2", label: "Co-signer 1" },
      { key: "tenant3", label: "Co-signer 2" },
    ],
  },
  {
    label: "Property",
    icon: "🏠",
    fields: [{ key: "premises", label: "Premises Address" }],
  },
  {
    label: "Lease Term",
    icon: "📅",
    fields: [
      { key: "term_begin", label: "Start Date (MM/DD/YYYY)" },
      { key: "term_end", label: "End Date (MM/DD/YYYY)" },
      { key: "first_payment", label: "First Payment Date" },
      { key: "void_date", label: "Deposit Check Void Date" },
    ],
  },
  {
    label: "Financial",
    icon: "💰",
    fields: [
      { key: "monthly_rent", label: "Monthly Rent" },
      { key: "security_deposit", label: "Security Deposit" },
      { key: "movein_total", label: "Move-In Total" },
      { key: "late_fee_pct", label: "Late Fee %" },
      { key: "returned_check", label: "Returned Check Fee" },
      { key: "water_fee", label: "Water Fee/Month" },
    ],
  },
  {
    label: "Deposit Bank",
    icon: "🏦",
    fields: [
      { key: "deposit_bank", label: "Deposit Bank Name" },
      { key: "deposit_addr", label: "Bank Address" },
    ],
  },
  {
    label: "Agent Info",
    icon: "🏢",
    fields: [
      { key: "landlord", label: "Landlord Entity" },
      { key: "agent", label: "Managing Agent" },
      { key: "agent_addr", label: "Agent Address" },
      { key: "agent_phone", label: "Agent Phone" },
      { key: "agent_email", label: "Agent Email" },
    ],
  },
];

// ── HTML Lease Preview ────────────────────────────────────────────────────────

function buildLeaseHtml(d: NCLeaseData): string {
  const tenants = [d.tenant1, d.tenant2, d.tenant3].filter(Boolean).join(", ");
  const sigLine = `<div style="display:flex;align-items:flex-end;margin-bottom:12px;gap:8px;">
    <span style="font-weight:600;white-space:nowrap;min-width:160px;"></span>
    <div style="flex:1;border-bottom:1px solid #333;"></div>
    <span style="font-weight:600;white-space:nowrap;">Date:</span>
    <div style="width:80px;border-bottom:1px solid #333;"></div>
  </div>`;

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  *{box-sizing:border-box;margin:0;padding:0;}
  body{font-family:Georgia,serif;font-size:9pt;color:#111;background:#fff;padding:24px 32px;max-width:720px;margin:0 auto;}
  .band{background:#1a2d50;color:#fff;text-align:center;padding:8px 12px;margin-bottom:12px;}
  .band h1{font-size:13pt;letter-spacing:.5px;}
  .gold{border-bottom:2px solid #b8963e;margin:10px 0;}
  .gold-top{border-top:2px solid #b8963e;}
  .ltblue{background:#ccdff0;text-align:center;padding:5px 8px;margin-bottom:10px;font-weight:600;}
  .sum-table{width:100%;border-collapse:collapse;margin-bottom:12px;font-size:9pt;}
  .sum-table td{padding:5px 7px;border-bottom:1px solid #b8963e;}
  .sum-table .lbl{background:#ccdff0;width:140px;font-weight:700;color:#1a2d50;white-space:nowrap;}
  .sum-table .val{text-decoration:underline;}
  .sum-table .val-bold{text-decoration:underline;font-weight:700;color:#1a2d50;}
  .fin-table{width:100%;border-collapse:collapse;margin-bottom:10px;font-size:9pt;}
  .fin-table td{padding:4px 7px;border-bottom:1px solid #b8963e;}
  .fin-table .lbl{background:#ccdff0;width:160px;font-weight:700;color:#1a2d50;}
  .fin-table .val{text-decoration:underline;}
  .fin-table .val-bold{text-decoration:underline;font-weight:700;color:#1a2d50;}
  .sec-title{font-weight:700;color:#b8963e;margin:10px 0 4px;font-size:9pt;font-family:Arial,sans-serif;}
  p{margin-bottom:7px;line-height:1.5;text-align:justify;font-size:9pt;}
  .sig-row{display:flex;align-items:flex-end;margin-bottom:10px;gap:8px;}
  .sig-label{font-weight:700;white-space:nowrap;min-width:180px;}
  .sig-line{flex:1;border-bottom:1px solid #333;}
  .sig-date{font-weight:700;white-space:nowrap;}
  .sig-date-line{width:80px;border-bottom:1px solid #333;}
  .doc-item{margin:3px 0 3px 20px;font-size:9pt;}
  .cover-note{font-size:8pt;text-align:center;line-height:1.5;}
  .util-hdr{font-weight:700;color:#b8963e;margin-top:8px;margin-bottom:4px;}
  .util-body{margin-left:12px;margin-bottom:5px;line-height:1.5;}
  .page-break{border-top:3px solid #1a2d50;margin:28px 0;padding-top:4px;text-align:center;font-size:7.5pt;color:#888;letter-spacing:.5px;}
  .footer{border-top:1px solid #888;padding-top:4px;margin-top:20px;font-size:7.5pt;color:#555;text-align:center;}
  .u{text-decoration:underline;}
</style>
</head>
<body>

<!-- PAGE 1: COVER -->
<div class="band"><h1>MOVE-IN LEASE PACKET</h1></div>
<div class="gold"></div>
<table class="sum-table">
  <tr><td class="lbl">Tenant(s):</td><td class="val">${tenants}</td></tr>
  <tr><td class="lbl">Landlord:</td><td class="val">${d.landlord}</td></tr>
  <tr><td class="lbl">Premises:</td><td class="val">${d.premises}</td></tr>
  <tr><td class="lbl">Term:</td><td class="val">${d.term_begin} – ${d.term_end}</td></tr>
  <tr><td class="lbl">Monthly Rent:</td><td class="val">${d.monthly_rent}</td></tr>
  <tr><td class="lbl">Security Deposit:</td><td class="val">${d.security_deposit}</td></tr>
  <tr><td class="lbl">Move-In Total:</td><td class="val-bold">${d.movein_total}</td></tr>
</table>
<div class="gold"></div>
<p><strong>This packet contains:</strong></p>
<p class="doc-item">1. Residential Rental Agreement</p>
<p class="doc-item">2. Rules and Regulations</p>
<p class="doc-item">3. Maintenance Addendum</p>
<p class="doc-item">4. Rent Payment Methods</p>
<p class="doc-item">5. Electronic Communications Agreement</p>
<p class="doc-item">6. Lead-Based Paint Disclosure</p>
<p class="doc-item">7. Excess Vehicle Addendum</p>
<p class="doc-item">8. Military Status Addendum</p>
<p class="doc-item">9. Pet Addendum</p>
<p class="doc-item">10. Tenant Indemnification and Hold Harmless Addendum</p>
<div class="gold"></div>
<p class="cover-note">NOTE: THIS AGREEMENT WILL BECOME LEGALLY BINDING ONLY WHEN SIGNED BY TENANT AND BY OR ON BEHALF OF LANDLORD. IF MOVE-IN FEES ARE NOT PAID BY THE CONTRACT START DATE, CONTRACT BECOMES NULL AND VOID.</p>

<!-- PAGE 2: UTILITY SETUP -->
<div class="page-break">— PAGE 2 — UTILITY SETUP INSTRUCTIONS —</div>
<div class="band"><h1 style="font-size:11pt;">UTILITY SETUP INSTRUCTIONS</h1></div>
<div class="ltblue">${d.premises}</div>
<div class="util-hdr">ELECTRIC</div>
<div class="util-body"><strong>Duke Energy</strong> — (800) 653-5307 | duke-energy.com<br>Set up service in your name effective your move-in date or earlier. Required before keys are issued.</div>
<div class="util-hdr">WATER / SEWER</div>
<div class="util-body">Water is <strong>sub-metered and billed by Amkor Holdings</strong> (~${d.water_fee}/month). <strong>No separate water account required.</strong> Sewer/septic included in rent.</div>
<div class="util-hdr">TRASH / RECYCLING</div>
<div class="util-body">Included in rental — no separate account required.</div>
<div class="util-hdr">INTERNET / CABLE</div>
<div class="util-body">Tenant's responsibility — contact your preferred provider.</div>
<div class="gold" style="margin-top:16px;"></div>
<p>By signing below, tenant(s) acknowledge receipt of these utility setup instructions:</p>
${[`Manager / Landlord`, `Tenant — ${d.tenant1}`, d.tenant2 ? `Cosigner 1 — ${d.tenant2}` : "", d.tenant3 ? `Cosigner 2 — ${d.tenant3}` : ""].filter(Boolean).map(label => `<div class="sig-row"><span class="sig-label">${label}:</span><div class="sig-line"></div><span class="sig-date">Date:</span><div class="sig-date-line"></div></div>`).join("")}

<!-- PAGE 3: RESIDENTIAL RENTAL AGREEMENT -->
<div class="page-break">— PAGE 3 — RESIDENTIAL RENTAL AGREEMENT —</div>
<div class="band"><h1 style="font-size:11pt;">RESIDENTIAL RENTAL AGREEMENT</h1></div>
<div class="ltblue">${d.premises}</div>
<table class="fin-table">
  <tr><td class="lbl">MONTHLY RENT</td><td class="val">${d.monthly_rent}</td></tr>
  <tr><td class="lbl">LATE FEE</td><td class="val">${d.late_fee_pct} of monthly rent after grace period</td></tr>
  <tr><td class="lbl">RETURNED CHECK FEE</td><td class="val">${d.returned_check}</td></tr>
  <tr><td class="lbl">SECURITY DEPOSIT</td><td class="val">${d.security_deposit}</td></tr>
  <tr><td class="lbl">MOVE-IN TOTAL</td><td class="val-bold">${d.movein_total}</td></tr>
</table>
<div class="gold"></div>
<div class="sec-title">1. PAYMENT OF RENT</div>
<p>Tenant agrees to pay <span class="u">${d.monthly_rent}</span>/month on or before the <span class="u">1st</span> of each month to Amkor Holdings, LLC, <span class="u">${d.agent_addr}</span>. First payment of <span class="u">${d.monthly_rent}</span> due <span class="u">${d.first_payment}</span>.</p>
<div class="sec-title">2. LATE PAYMENT OF RENT</div>
<p>If rent is not received within the grace period, Tenant pays a late fee of <span class="u">${d.late_fee_pct}</span> of monthly rent, in addition to the full rent payment.</p>
<div class="sec-title">3. RETURNED CHECKS</div>
<p>Tenant pays a returned check charge of <span class="u">${d.returned_check}</span> per returned check, plus any bank fees. After one returned check, all future payments must be certified check or money order.</p>
<div class="sec-title">4. SECURITY DEPOSIT</div>
<p>Tenant has deposited <span class="u">${d.security_deposit}</span> held at <span class="u">${d.deposit_bank}</span>, <span class="u">${d.deposit_addr}</span>. Not to be applied as rent. Landlord returns deposit within 30 days of termination, less lawful deductions. Deposit check made out to <span class="u">${d.tenant1}</span> voids if not cashed by <span class="u">${d.void_date}</span>.</p>
<div class="sec-title">5. UTILITIES</div>
<p>Tenant responsible for electric. Water sub-metered by Landlord (~<span class="u">${d.water_fee}</span>/month billed on ledger). Sewer/septic and trash included in rent. Internet/cable at Tenant's expense.</p>
<div class="sec-title">6. LANDLORD'S RIGHT OF ENTRY</div>
<p>Landlord may enter with 24-hour notice for inspection, repairs, or showings. Landlord may enter without notice in emergencies.</p>
<div class="sec-title">7. LEASEHOLD IMPROVEMENTS</div>
<p>No alterations without prior written consent of Landlord. All approved alterations become Landlord's property upon termination.</p>
<div class="sec-title">8. MAINTENANCE</div>
<p>Tenant shall keep premises clean and sanitary, properly dispose of garbage, and promptly report all defects or dangerous conditions to Landlord.</p>
<div class="sec-title">9. DAMAGES</div>
<p>Tenant liable for all damages beyond normal wear and tear caused by Tenant, family, guests, or invitees.</p>
<div class="sec-title">10. FIRE OR CASUALTY</div>
<p>If premises destroyed or rendered uninhabitable by casualty not caused by Tenant's negligence, Landlord may terminate or repair. Rent abates pro rata during uninhabitability.</p>

<!-- PAGE 4 -->
<div class="page-break">— PAGE 4 — AGREEMENT (CONTINUED) —</div>
<div class="band"><h1 style="font-size:11pt;">RESIDENTIAL RENTAL AGREEMENT (Continued)</h1></div>
<div class="sec-title">11. SUBLEASING</div>
<p>Tenant shall not sublet or assign without prior written consent of Landlord. Unauthorized subletting is cause for lease termination.</p>
<div class="sec-title">12. ASSIGNMENT</div>
<p>Landlord may assign this lease without consent of Tenant. Tenant's obligations may not be assigned without written consent.</p>
<div class="sec-title">13. ABANDONMENT</div>
<p>If Tenant abandons premises, Landlord may terminate and re-let. Personal property remaining may be disposed of per North Carolina law.</p>
<div class="sec-title">14. TERMINATION OF TENANCY</div>
<p>At lease expiration, Tenant shall vacate and surrender premises in good condition, reasonable wear and tear excepted. 30-day written notice required for non-renewal.</p>
<div class="sec-title">15. LEAD-BASED PAINT DISCLOSURE (Pre-1978 Housing)</div>
<p>Landlord discloses any known information on lead-based paint hazards. Tenant has received EPA pamphlet "Protect Your Family from Lead in Your Home."</p>
<div class="sec-title">16. HOLD HARMLESS</div>
<p>Tenant holds Landlord harmless from claims arising from loss of life, personal injury, or property damage occurring at the premises from Tenant's occupancy or use.</p>
<div class="sec-title">17. LANDLORD'S TITLE</div>
<p>Tenant's right to quiet enjoyment is conditioned on performance of all obligations herein.</p>
<div class="sec-title">18. MISCELLANEOUS</div>
<p>This lease is the entire agreement between the parties. Governed by North Carolina law. Time is of the essence.</p>
<div class="sec-title">19. MANAGING AGENT</div>
<p>${d.agent} | ${d.agent_addr} | ${d.agent_phone} | ${d.agent_email}</p>
<div class="gold" style="margin-top:16px;"></div>
<p><strong>SIGNATURES</strong></p>
${[`Manager / Landlord`, `Tenant — ${d.tenant1}`, d.tenant2 ? `Cosigner 1 — ${d.tenant2}` : "", d.tenant3 ? `Cosigner 2 — ${d.tenant3}` : ""].filter(Boolean).map(label => `<div class="sig-row"><span class="sig-label">${label}:</span><div class="sig-line"></div><span class="sig-date">Date:</span><div class="sig-date-line"></div></div>`).join("")}

<div class="footer">
  Amkor Holdings, LLC | 301 S. McDowell St., Suite 125-1971, Charlotte, NC 28204 | (704) 228-2540 | manager@amkorholdings.com
</div>
</body>
</html>`;
}

// ── Main Component ────────────────────────────────────────────────────────────

export function LeaseEditorClient({ leaseId, initialData, signers }: Props) {
  const router = useRouter();
  const [data, setData] = useState<NCLeaseData>(initialData);
  const [openGroup, setOpenGroup] = useState<string | null>("Tenants");
  const [status, setStatus] = useState<string>("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [showSendConfirm, setShowSendConfirm] = useState(false);

  // Left panel tab: "fields" | "documents"
  const [leftTab, setLeftTab] = useState<"fields" | "documents">("fields");

  // Buildium Document Library state
  const [docGroups, setDocGroups] = useState<BuildiumGroup[]>([]);
  const [docLoading, setDocLoading] = useState(false);
  const [docError, setDocError] = useState<string | null>(null);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [docStateFilter, setDocStateFilter] = useState<"ALL" | "NC" | "OR">("ALL");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [isImporting, setIsImporting] = useState(false);

  // AI drawer state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiInput, setAiInput] = useState("");
  const [aiMessages, setAiMessages] = useState<AiMessage[]>([]);
  const [aiLoading, setAiLoading] = useState(false);
  const aiInputRef = useRef<HTMLTextAreaElement>(null);

  // Load buildium docs when Documents tab opens
  useEffect(() => {
    if (leftTab !== "documents" || docGroups.length > 0 || docLoading) return;
    setDocLoading(true);
    setDocError(null);
    fetch("/api/buildium-documents")
      .then((r) => r.json())
      .then((json) => {
        setDocGroups(json.groups ?? []);
      })
      .catch((e) => setDocError(String(e)))
      .finally(() => setDocLoading(false));
  }, [leftTab, docGroups.length, docLoading]);

  const toggleDoc = useCallback((path: string) => {
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }, []);

  const toggleGroup = useCallback((buildiumId: string) => {
    setExpandedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(buildiumId)) next.delete(buildiumId); else next.add(buildiumId);
      return next;
    });
  }, []);

  const handleImportDocs = useCallback(async () => {
    if (selectedPaths.size === 0) return;
    setIsImporting(true);
    setStatus(`Importing ${selectedPaths.size} document(s)…`);
    try {
      const res = await fetch("/api/buildium-documents/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ paths: Array.from(selectedPaths) }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Import failed");

      // Apply extracted fields
      if (json.fields && Object.keys(json.fields).length > 0) {
        setData((prev) => ({ ...prev, ...json.fields }));
        setStatus(`✅ Imported ${json.docCount} doc(s) — fields pre-filled from AI.`);
      } else {
        setStatus(`✅ Imported ${json.docCount} doc(s) — merged PDF ready.`);
      }

      // Show merged PDF in preview
      if (json.mergedUrl) {
        setPdfUrl(json.mergedUrl);
      }

      // Switch back to fields tab
      setLeftTab("fields");
    } catch (err) {
      setStatus(`❌ Import failed: ${String(err)}`);
    } finally {
      setIsImporting(false);
    }
  }, [selectedPaths]);

  const updateField = useCallback(<K extends keyof NCLeaseData>(key: K, value: NCLeaseData[K]) => {
    setData((prev) => ({ ...prev, [key]: value }));
    setPdfUrl(null); // reset PDF when data changes
  }, []);

  const handleGeneratePdf = useCallback(async () => {
    setIsGenerating(true);
    setStatus("Generating PDF…");
    try {
      const res = await fetch(`/api/leases/${leaseId}/generate-pdf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseData: data }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "PDF generation failed");
      setPdfUrl(json.signedUrl ?? null);
      setStatus("✅ PDF generated — review below.");
    } catch (err) {
      setStatus(`❌ ${String(err)}`);
    } finally {
      setIsGenerating(false);
    }
  }, [leaseId, data]);

  const handleSendToSign = useCallback(async () => {
    if (!pdfUrl) {
      setStatus("Generate the PDF first, then send to sign.");
      return;
    }
    setShowSendConfirm(true);
  }, [pdfUrl]);

  const confirmSend = useCallback(async () => {
    setShowSendConfirm(false);
    setIsSending(true);
    setStatus("Uploading to DocuSeal and sending for signature…");
    try {
      const res = await fetch(`/api/leases/${leaseId}/send-for-sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signers }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Send failed");
      setStatus("✅ Lease sent to all signers!");
      setTimeout(() => router.push(`/leases/${leaseId}`), 2000);
    } catch (err) {
      setStatus(`❌ Send failed: ${String(err)}`);
    } finally {
      setIsSending(false);
    }
  }, [leaseId, signers, router]);

  const handleAiSend = useCallback(async () => {
    const instruction = aiInput.trim();
    if (!instruction || aiLoading) return;
    setAiInput("");
    setAiMessages((prev) => [...prev, { role: "user", text: instruction }]);
    setAiLoading(true);
    try {
      const res = await fetch(`/api/leases/${leaseId}/ai-edit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ instruction, currentData: data }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "AI edit failed");
      const { updates, explanation } = json as { updates: Partial<NCLeaseData>; explanation: string };
      setData((prev) => ({ ...prev, ...updates }));
      setPdfUrl(null);
      const changedFields = Object.keys(updates);
      const summary = changedFields.length > 0
        ? `Updated: ${changedFields.join(", ")}.`
        : "No fields changed.";
      setAiMessages((prev) => [...prev, { role: "assistant", text: explanation || summary }]);
    } catch (err) {
      setAiMessages((prev) => [...prev, { role: "assistant", text: `Error: ${String(err)}` }]);
    } finally {
      setAiLoading(false);
      setTimeout(() => aiInputRef.current?.focus(), 100);
    }
  }, [aiInput, aiLoading, leaseId, data]);

  const leaseHtml = buildLeaseHtml(data);
  const tenants = [data.tenant1, data.tenant2, data.tenant3].filter(Boolean).join(", ");

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100vh", overflow: "hidden", fontFamily: "system-ui, sans-serif", background: "#f4f6fa" }}>

      {/* TOP BAR */}
      <div style={{ background: "#1a2d50", color: "#fff", padding: "10px 20px", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
        <div>
          <button onClick={() => router.back()} style={{ background: "none", border: "none", color: "#93b8e0", cursor: "pointer", fontSize: 13, marginRight: 12 }}>
            ← Back to Lease
          </button>
          <span style={{ fontWeight: 700, fontSize: 15 }}>Lease Editor</span>
          <span style={{ color: "#93b8e0", fontSize: 12, marginLeft: 12 }}>{tenants || "—"}</span>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {status && (
            <span style={{ fontSize: 12, color: status.startsWith("❌") ? "#fca5a5" : status.startsWith("✅") ? "#86efac" : "#fde68a" }}>
              {status}
            </span>
          )}
          <button
            onClick={handleGeneratePdf}
            disabled={isGenerating}
            style={{ background: "#b8963e", color: "#fff", border: "none", borderRadius: 6, padding: "7px 16px", fontWeight: 600, fontSize: 13, cursor: isGenerating ? "not-allowed" : "pointer", opacity: isGenerating ? 0.7 : 1 }}
          >
            {isGenerating ? "Generating…" : "Generate PDF"}
          </button>
          <button
            onClick={handleSendToSign}
            disabled={isSending || !pdfUrl}
            style={{ background: pdfUrl ? "#16a34a" : "#555", color: "#fff", border: "none", borderRadius: 6, padding: "7px 16px", fontWeight: 600, fontSize: 13, cursor: (isSending || !pdfUrl) ? "not-allowed" : "pointer", opacity: (isSending || !pdfUrl) ? 0.7 : 1 }}
          >
            {isSending ? "Sending…" : "Send to Sign ✍"}
          </button>
        </div>
      </div>

      {/* MAIN BODY */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>

        {/* LEFT: FORM + DOCUMENTS */}
        <div style={{ width: 340, background: "#fff", borderRight: "1px solid #e2e8f0", display: "flex", flexDirection: "column", flexShrink: 0 }}>

          {/* Tab switcher */}
          <div style={{ display: "flex", borderBottom: "2px solid #e2e8f0", flexShrink: 0 }}>
            {(["fields", "documents"] as const).map((tab) => (
              <button
                key={tab}
                onClick={() => setLeftTab(tab)}
                style={{
                  flex: 1, padding: "10px 0", border: "none", background: "transparent",
                  fontWeight: 700, fontSize: 12, letterSpacing: ".05em",
                  color: leftTab === tab ? "#1a2d50" : "#94a3b8",
                  borderBottom: leftTab === tab ? "2px solid #1a2d50" : "2px solid transparent",
                  marginBottom: -2, cursor: "pointer", textTransform: "uppercase",
                }}
              >
                {tab === "fields" ? "📝 Fields" : "📂 Documents"}
              </button>
            ))}
          </div>

          {/* FIELDS TAB */}
          {leftTab === "fields" && (
          <div style={{ overflowY: "auto", flex: 1 }}>
          {FIELD_GROUPS.map((group) => (
            <div key={group.label} style={{ borderBottom: "1px solid #e2e8f0" }}>
              <button
                onClick={() => setOpenGroup(openGroup === group.label ? null : group.label)}
                style={{ width: "100%", textAlign: "left", background: openGroup === group.label ? "#f0f7ff" : "transparent", border: "none", padding: "10px 16px", display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontWeight: 600, fontSize: 13, color: "#1e293b" }}
              >
                <span>{group.icon}</span>
                <span>{group.label}</span>
                <span style={{ marginLeft: "auto", color: "#94a3b8" }}>{openGroup === group.label ? "▲" : "▼"}</span>
              </button>
              {openGroup === group.label && (
                <div style={{ padding: "4px 16px 12px" }}>
                  {group.fields.map((f) => (
                    <div key={f.key} style={{ marginBottom: 10 }}>
                      <label style={{ display: "block", fontSize: 11, color: "#64748b", marginBottom: 3, fontWeight: 600 }}>
                        {f.label}
                      </label>
                      <input
                        type="text"
                        value={((data as unknown) as Record<string, string>)[f.key] ?? ""}
                        onChange={(e) => updateField(f.key as keyof NCLeaseData, e.target.value as NCLeaseData[keyof NCLeaseData])}
                        style={{ width: "100%", border: "1px solid #cbd5e1", borderRadius: 5, padding: "5px 8px", fontSize: 12, outline: "none" }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* Signers info */}
          <div style={{ padding: "12px 16px", borderBottom: "1px solid #e2e8f0" }}>
            <div style={{ fontWeight: 700, fontSize: 12, color: "#64748b", letterSpacing: ".05em", marginBottom: 8 }}>SIGNERS</div>
            {signers.length === 0 && <p style={{ fontSize: 12, color: "#94a3b8" }}>No signers found in DB.</p>}
            {signers.map((s, i) => (
              <div key={i} style={{ fontSize: 12, marginBottom: 4, background: "#f8fafc", borderRadius: 4, padding: "5px 8px" }}>
                <span style={{ fontWeight: 600, color: "#1e293b" }}>{s.name}</span>
                <span style={{ color: "#64748b", marginLeft: 6 }}>{s.role}</span>
                <div style={{ color: "#2563eb", fontSize: 11 }}>{s.email}</div>
              </div>
            ))}
          </div>
          </div>
          )} {/* end FIELDS TAB */}

          {/* DOCUMENTS TAB */}
          {leftTab === "documents" && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
            {/* Import button + state filter */}
            <div style={{ padding: "10px 12px", borderBottom: "1px solid #e2e8f0", flexShrink: 0 }}>
              <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
                {(["ALL", "NC", "OR"] as const).map((s) => (
                  <button key={s} onClick={() => setDocStateFilter(s)} style={{
                    padding: "3px 10px", borderRadius: 4, border: "1px solid",
                    borderColor: docStateFilter === s ? "#1a2d50" : "#e2e8f0",
                    background: docStateFilter === s ? "#1a2d50" : "#fff",
                    color: docStateFilter === s ? "#fff" : "#64748b",
                    fontSize: 11, fontWeight: 700, cursor: "pointer",
                  }}>{s}</button>
                ))}
                <span style={{ marginLeft: "auto", fontSize: 11, color: "#94a3b8", alignSelf: "center" }}>
                  {selectedPaths.size} selected
                </span>
              </div>
              <button
                onClick={handleImportDocs}
                disabled={selectedPaths.size === 0 || isImporting}
                style={{
                  width: "100%", padding: "8px 0", background: selectedPaths.size > 0 ? "#1a2d50" : "#e2e8f0",
                  color: selectedPaths.size > 0 ? "#fff" : "#94a3b8", border: "none", borderRadius: 6,
                  fontWeight: 700, fontSize: 13, cursor: selectedPaths.size > 0 && !isImporting ? "pointer" : "not-allowed",
                }}
              >
                {isImporting ? "⏳ Importing…" : `📥 Open in Editor (${selectedPaths.size})`}
              </button>
            </div>

            {/* Doc list */}
            <div style={{ flex: 1, overflowY: "auto" }}>
              {docLoading && (
                <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
                  Loading documents…
                </div>
              )}
              {docError && (
                <div style={{ padding: 16, color: "#ef4444", fontSize: 12 }}>Error: {docError}</div>
              )}
              {!docLoading && !docError && docGroups.length === 0 && (
                <div style={{ padding: 24, textAlign: "center", color: "#94a3b8", fontSize: 13 }}>
                  No Buildium documents found.
                </div>
              )}
              {docGroups
                .filter((g) => docStateFilter === "ALL" || g.state === docStateFilter)
                .map((group) => {
                  const groupKey = group.buildiumId;
                  const isExpanded = expandedGroups.has(groupKey);
                  const selectedInGroup = group.docs.filter((d) => selectedPaths.has(d.path)).length;
                  return (
                    <div key={groupKey} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      {/* Group header */}
                      <button
                        onClick={() => toggleGroup(groupKey)}
                        style={{
                          width: "100%", textAlign: "left", background: isExpanded ? "#f0f7ff" : "#fafafa",
                          border: "none", padding: "8px 12px", cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                          <span style={{ fontSize: 11, color: "#94a3b8" }}>{isExpanded ? "▼" : "▶"}</span>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 12, color: "#1e293b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {group.property}{group.unit ? ` — ${group.unit}` : ""}
                            </div>
                            <div style={{ fontSize: 11, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                              {group.tenants || "Unknown"}
                            </div>
                          </div>
                          <span style={{ fontSize: 10, background: group.state === "NC" ? "#dbeafe" : "#dcfce7", color: group.state === "NC" ? "#1d4ed8" : "#15803d", borderRadius: 3, padding: "1px 5px", fontWeight: 700 }}>
                            {group.state}
                          </span>
                          {selectedInGroup > 0 && (
                            <span style={{ fontSize: 10, background: "#b8963e", color: "#fff", borderRadius: 10, padding: "1px 6px", fontWeight: 700 }}>
                              {selectedInGroup}
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: 10, color: "#94a3b8", marginTop: 2, marginLeft: 17 }}>
                          {group.docs.length} doc{group.docs.length !== 1 ? "s" : ""}
                        </div>
                      </button>

                      {/* Docs list */}
                      {isExpanded && (
                        <div style={{ background: "#fff", padding: "4px 8px 8px" }}>
                          {group.docs.map((doc) => {
                            const checked = selectedPaths.has(doc.path);
                            return (
                              <label
                                key={doc.path}
                                style={{
                                  display: "flex", alignItems: "flex-start", gap: 8, padding: "5px 6px",
                                  cursor: "pointer", borderRadius: 4,
                                  background: checked ? "#f0f7ff" : "transparent",
                                  marginBottom: 2,
                                }}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleDoc(doc.path)}
                                  style={{ marginTop: 2, flexShrink: 0 }}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontSize: 12, color: "#1e293b", fontWeight: checked ? 600 : 400, wordBreak: "break-all" }}>
                                    {doc.name}
                                  </div>
                                  {doc.size > 0 && (
                                    <div style={{ fontSize: 10, color: "#94a3b8" }}>
                                      {doc.size > 1000000 ? `${(doc.size / 1000000).toFixed(1)}MB` : `${Math.round(doc.size / 1024)}KB`}
                                    </div>
                                  )}
                                </div>
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          </div>
          )} {/* end DOCUMENTS TAB */}

        </div>

        {/* RIGHT: PREVIEW */}
        <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          <div style={{ padding: "8px 16px", background: "#f8fafc", borderBottom: "1px solid #e2e8f0", display: "flex", alignItems: "center", gap: 12 }}>
            <span style={{ fontWeight: 700, fontSize: 12, color: "#64748b" }}>
              {pdfUrl ? "📄 PDF READY — REVIEW BEFORE SENDING" : "👁 LIVE PREVIEW (HTML)"}
            </span>
            {pdfUrl && (
              <a href={pdfUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, color: "#2563eb", fontWeight: 600 }}>
                Open PDF in new tab ↗
              </a>
            )}
            {pdfUrl && (
              <button onClick={() => setPdfUrl(null)} style={{ fontSize: 11, color: "#94a3b8", background: "none", border: "none", cursor: "pointer" }}>
                Back to HTML preview
              </button>
            )}
          </div>

          {pdfUrl ? (
            <iframe
              src={pdfUrl}
              style={{ flex: 1, border: "none", background: "#fff" }}
              title="Lease PDF Preview"
            />
          ) : (
            <iframe
              srcDoc={leaseHtml}
              style={{ flex: 1, border: "none", background: "#fff" }}
              title="Lease HTML Preview"
              sandbox="allow-same-origin"
            />
          )}
        </div>
      </div>

      {/* AI FLOATING BUTTON */}
      <button
        onClick={() => setAiOpen(true)}
        style={{
          position: "fixed", bottom: 24, right: 24, width: 56, height: 56,
          background: "#1a2d50", color: "#fff", borderRadius: "50%", border: "none",
          boxShadow: "0 4px 20px rgba(0,0,0,.3)", cursor: "pointer", fontSize: 22,
          display: aiOpen ? "none" : "flex", alignItems: "center", justifyContent: "center", zIndex: 100,
        }}
        title="AI Lease Editor"
      >
        ✦
      </button>

      {/* AI DRAWER */}
      {aiOpen && (
        <div style={{
          position: "fixed", right: 0, top: 0, bottom: 0, width: 360,
          background: "#fff", boxShadow: "-4px 0 24px rgba(0,0,0,.18)", display: "flex", flexDirection: "column", zIndex: 200,
        }}>
          {/* Drawer header */}
          <div style={{ background: "#1a2d50", color: "#fff", padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>✦ AI Lease Editor</div>
              <div style={{ fontSize: 11, color: "#93b8e0", marginTop: 2 }}>Describe a change in plain English</div>
            </div>
            <button onClick={() => setAiOpen(false)} style={{ background: "none", border: "none", color: "#93b8e0", cursor: "pointer", fontSize: 18, lineHeight: 1 }}>✕</button>
          </div>

          {/* Messages */}
          <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
            {aiMessages.length === 0 && (
              <div style={{ color: "#94a3b8", fontSize: 12, textAlign: "center", marginTop: 20 }}>
                <div style={{ fontSize: 24, marginBottom: 8 }}>✦</div>
                <p>Tell me what to change.</p>
                <p style={{ marginTop: 8, color: "#cbd5e1" }}>Examples:</p>
                <p style={{ marginTop: 4, color: "#64748b", fontStyle: "italic" }}>"Remove the holding deposit"</p>
                <p style={{ marginTop: 4, color: "#64748b", fontStyle: "italic" }}>"Change rent to $850"</p>
                <p style={{ marginTop: 4, color: "#64748b", fontStyle: "italic" }}>"Set lease term to Jan 1 – Dec 31 2027"</p>
              </div>
            )}
            {aiMessages.map((msg, i) => (
              <div key={i} style={{ display: "flex", justifyContent: msg.role === "user" ? "flex-end" : "flex-start" }}>
                <div style={{
                  maxWidth: "85%", padding: "8px 12px", borderRadius: 10,
                  background: msg.role === "user" ? "#1a2d50" : "#f1f5f9",
                  color: msg.role === "user" ? "#fff" : "#1e293b",
                  fontSize: 13, lineHeight: 1.5,
                }}>
                  {msg.text}
                </div>
              </div>
            ))}
            {aiLoading && (
              <div style={{ display: "flex", justifyContent: "flex-start" }}>
                <div style={{ padding: "8px 12px", borderRadius: 10, background: "#f1f5f9", color: "#64748b", fontSize: 13 }}>
                  Thinking…
                </div>
              </div>
            )}
          </div>

          {/* Input */}
          <div style={{ padding: 12, borderTop: "1px solid #e2e8f0", display: "flex", gap: 8 }}>
            <textarea
              ref={aiInputRef}
              value={aiInput}
              onChange={(e) => setAiInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); handleAiSend(); } }}
              placeholder="Describe a lease change…"
              rows={3}
              style={{ flex: 1, border: "1px solid #cbd5e1", borderRadius: 6, padding: "7px 10px", fontSize: 13, resize: "none", outline: "none", fontFamily: "inherit" }}
            />
            <button
              onClick={handleAiSend}
              disabled={!aiInput.trim() || aiLoading}
              style={{ background: "#1a2d50", color: "#fff", border: "none", borderRadius: 6, padding: "0 14px", fontWeight: 700, fontSize: 14, cursor: (!aiInput.trim() || aiLoading) ? "not-allowed" : "pointer", opacity: (!aiInput.trim() || aiLoading) ? 0.6 : 1 }}
            >
              ↑
            </button>
          </div>
        </div>
      )}

      {/* SEND CONFIRMATION MODAL */}
      {showSendConfirm && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 300 }}>
          <div style={{ background: "#fff", borderRadius: 12, padding: 28, width: 440, boxShadow: "0 20px 60px rgba(0,0,0,.3)" }}>
            <h2 style={{ fontSize: 18, fontWeight: 700, color: "#1a2d50", marginBottom: 12 }}>Send Lease for Signature?</h2>
            <p style={{ color: "#475569", fontSize: 14, marginBottom: 16 }}>
              The PDF will be sent to the following signers via DocuSeal:
            </p>
            {signers.map((s, i) => (
              <div key={i} style={{ padding: "6px 10px", background: "#f8fafc", borderRadius: 6, marginBottom: 6, fontSize: 13 }}>
                <strong>{s.name}</strong> <span style={{ color: "#64748b" }}>({s.role})</span>
                <div style={{ color: "#2563eb", fontSize: 12 }}>{s.email}</div>
              </div>
            ))}
            <div style={{ display: "flex", gap: 10, marginTop: 20, justifyContent: "flex-end" }}>
              <button onClick={() => setShowSendConfirm(false)} style={{ padding: "8px 18px", border: "1px solid #cbd5e1", borderRadius: 6, background: "#fff", cursor: "pointer", fontSize: 14 }}>
                Cancel
              </button>
              <button onClick={confirmSend} style={{ padding: "8px 18px", background: "#16a34a", color: "#fff", border: "none", borderRadius: 6, fontWeight: 700, cursor: "pointer", fontSize: 14 }}>
                Yes, Send to Sign ✍
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
