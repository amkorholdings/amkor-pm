/**
 * NC Residential Lease — React-PDF template
 * Generates a professional multi-page lease PDF from structured lease data.
 */
import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
  Font,
} from "@react-pdf/renderer";

// ── Types ────────────────────────────────────────────────────────────────────

export interface NCLeaseData {
  tenant1: string;
  tenant2: string;
  tenant3: string;
  landlord: string;
  premises: string;
  term_begin: string;
  term_end: string;
  monthly_rent: string;
  late_fee_pct: string;
  returned_check: string;
  security_deposit: string;
  movein_total: string;
  deposit_bank: string;
  deposit_addr: string;
  void_date: string;
  water_fee: string;
  first_payment: string;
  agent: string;
  agent_addr: string;
  agent_phone: string;
  agent_email: string;
}

// ── Defaults (Amkor Holdings static values) ──────────────────────────────────

export const AMKOR_DEFAULTS = {
  landlord: "Liberty Church Land Trust",
  agent: "Amkor Holdings, LLC",
  agent_addr: "301 South McDowell Street, Suite 125-1971, Charlotte, NC 28204",
  agent_phone: "(704) 228-2540",
  agent_email: "manager@amkorholdings.com",
  late_fee_pct: "5%",
  returned_check: "$25.00",
  deposit_bank: "Truliant Federal Credit Union",
  deposit_addr: "3351 East Franklin Blvd., Gastonia, NC 28056",
  water_fee: "$25.00",
};

// ── Styles ───────────────────────────────────────────────────────────────────

const NAVY = "#1a2d50";
const GOLD = "#b8963e";
const LT_BLUE = "#ccdff0";

const S = StyleSheet.create({
  page: {
    paddingTop: 54,
    paddingBottom: 50,
    paddingHorizontal: 46,
    fontFamily: "Helvetica",
    fontSize: 8.5,
    color: "#000",
  },
  // Header / footer bands
  navyBand: {
    backgroundColor: NAVY,
    padding: "8 10",
    marginBottom: 8,
    textAlign: "center",
  },
  navyBandTitle: {
    color: "#fff",
    fontFamily: "Helvetica-Bold",
    fontSize: 14,
    letterSpacing: 0.5,
  },
  navyBandSmall: {
    color: "#fff",
    fontFamily: "Helvetica-Bold",
    fontSize: 10,
    letterSpacing: 0.3,
  },
  goldRule: {
    borderBottomWidth: 1.5,
    borderBottomColor: GOLD,
    marginVertical: 8,
  },
  grayRule: {
    borderBottomWidth: 0.4,
    borderBottomColor: "#888",
    marginVertical: 4,
  },
  ltBlueBar: {
    backgroundColor: LT_BLUE,
    padding: "5 8",
    marginBottom: 10,
    textAlign: "center",
  },
  // Footer
  footer: {
    position: "absolute",
    bottom: 20,
    left: 46,
    right: 46,
    textAlign: "center",
    fontSize: 7,
    color: "#555",
    borderTopWidth: 0.75,
    borderTopColor: "#888",
    paddingTop: 4,
  },
  // Cover page
  summaryRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: GOLD,
    borderLeftWidth: 0.5,
    borderLeftColor: GOLD,
    borderRightWidth: 0.5,
    borderRightColor: GOLD,
  },
  summaryLabel: {
    backgroundColor: LT_BLUE,
    width: 130,
    padding: "5 6",
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    color: NAVY,
  },
  summaryValue: {
    flex: 1,
    padding: "5 6",
    fontSize: 8.5,
    color: "#000",
    textDecoration: "underline",
  },
  summaryValueBold: {
    flex: 1,
    padding: "5 6",
    fontSize: 8.5,
    color: NAVY,
    fontFamily: "Helvetica-Bold",
    textDecoration: "underline",
  },
  summaryTopBorder: {
    borderTopWidth: 0.5,
    borderTopColor: GOLD,
  },
  // Body text
  body: {
    fontSize: 8.5,
    marginBottom: 4,
    lineHeight: 1.4,
    textAlign: "justify",
  },
  bodyBold: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8.5,
    marginBottom: 4,
  },
  sectionTitle: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8.5,
    color: GOLD,
    marginTop: 10,
    marginBottom: 3,
  },
  indent: {
    marginLeft: 14,
    fontSize: 8.5,
    marginBottom: 4,
    lineHeight: 1.4,
    textAlign: "justify",
  },
  sigLabel: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8.5,
    marginRight: 6,
  },
  sigLine: {
    flex: 1,
    borderBottomWidth: 0.5,
    borderBottomColor: "#000",
    marginBottom: 2,
  },
  sigRow: {
    flexDirection: "row",
    alignItems: "flex-end",
    marginBottom: 10,
    paddingBottom: 2,
  },
  sigDate: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8.5,
    marginLeft: 10,
    marginRight: 4,
  },
  sigDateLine: {
    width: 60,
    borderBottomWidth: 0.5,
    borderBottomColor: "#000",
    marginBottom: 2,
  },
  // Header table for RRA
  hdrTable: {
    flexDirection: "row",
    marginBottom: 2,
  },
  hdrCell: {
    backgroundColor: LT_BLUE,
    padding: "4 6",
    flex: 1,
    marginRight: 2,
  },
  hdrLabel: {
    fontFamily: "Helvetica-Bold",
    fontSize: 7,
    color: NAVY,
  },
  hdrValue: {
    fontSize: 8,
    textDecoration: "underline",
  },
  // Financial table
  finRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: GOLD,
  },
  finLabel: {
    fontFamily: "Helvetica-Bold",
    fontSize: 8,
    color: NAVY,
    backgroundColor: LT_BLUE,
    padding: "4 6",
    width: 160,
  },
  finValue: {
    padding: "4 6",
    fontSize: 8.5,
    flex: 1,
    textDecoration: "underline",
  },
  // Cover docs list
  docItem: {
    fontSize: 9,
    marginBottom: 3,
    marginLeft: 20,
  },
  coverNote: {
    fontSize: 7.5,
    textAlign: "center",
    lineHeight: 1.4,
  },
  // Utility
  utilHdr: {
    fontFamily: "Helvetica-Bold",
    fontSize: 9,
    color: GOLD,
    marginTop: 8,
    marginBottom: 3,
  },
  utilBody: {
    fontSize: 9,
    marginLeft: 12,
    marginBottom: 5,
    lineHeight: 1.4,
  },
  blueText: {
    color: "#1e4e8c",
    fontFamily: "Helvetica-Bold",
  },
});

// ── Helper components ─────────────────────────────────────────────────────────

function PageFooter({ page }: { page: number }) {
  return (
    <Text style={S.footer} fixed>
      Amkor Holdings, LLC | 301 S. McDowell St., Suite 125-1971, Charlotte, NC
      28204 | (704) 228-2540 | manager@amkorholdings.com | Page {page}
    </Text>
  );
}

function NavyBand({
  title,
  small,
}: {
  title: string;
  small?: boolean;
}) {
  return (
    <View style={S.navyBand}>
      <Text style={small ? S.navyBandSmall : S.navyBandTitle}>{title}</Text>
    </View>
  );
}

function GoldRule() {
  return <View style={S.goldRule} />;
}

function GrayRule() {
  return <View style={S.grayRule} />;
}

function SigBlock({
  labels,
}: {
  labels: string[];
}) {
  return (
    <View>
      <GrayRule />
      <Text style={{ ...S.blueText, marginBottom: 6 }}>SIGNATURES</Text>
      {labels.map((lbl, i) => (
        <View key={i}>
          <View style={S.sigRow}>
            <Text style={S.sigLabel}>{lbl}</Text>
            <View style={S.sigLine} />
            <Text style={S.sigDate}>Date:</Text>
            <View style={S.sigDateLine} />
          </View>
          {i < labels.length - 1 && <GrayRule />}
        </View>
      ))}
    </View>
  );
}

function SummaryTable({ data }: { data: NCLeaseData }) {
  const tenants = [data.tenant1, data.tenant2, data.tenant3]
    .filter(Boolean)
    .join(", ");

  const rows: [string, string, boolean][] = [
    ["Tenant(s):", tenants, false],
    ["Landlord:", data.landlord, false],
    ["Premises:", data.premises, false],
    ["Term:", `${data.term_begin} – ${data.term_end}`, false],
    ["Monthly Rent:", data.monthly_rent, false],
    ["Security Deposit:", data.security_deposit, false],
    ["Move-In Total:", data.movein_total, true],
  ];

  return (
    <View>
      {rows.map(([label, value, bold], i) => (
        <View
          key={i}
          style={[S.summaryRow, i === 0 ? S.summaryTopBorder : {}]}
        >
          <Text style={S.summaryLabel}>{label}</Text>
          <Text style={bold ? S.summaryValueBold : S.summaryValue}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

// ── Cover Page ────────────────────────────────────────────────────────────────

function CoverPage({ data }: { data: NCLeaseData }) {
  return (
    <Page size="LETTER" style={S.page}>
      <NavyBand title="MOVE-IN LEASE PACKET" />
      <GoldRule />

      <SummaryTable data={data} />

      <GoldRule />

      <Text style={S.bodyBold}>
        This packet contains the following documents:
      </Text>
      {[
        "1.  Residential Rental Agreement",
        "2.  Rules and Regulations",
        "3.  Maintenance Addendum",
        "4.  Rent Payment Methods",
        "5.  Electronic Communications Agreement",
        "6.  Disclosure of Information on Lead-Based Paint and Lead-Based Paint Hazards",
        "7.  Excess Vehicle Addendum",
        "8.  Military Status Addendum",
        "9.  Pet Addendum",
        "10. Tenant Indemnification and Hold Harmless Addendum",
      ].map((d, i) => (
        <Text key={i} style={S.docItem}>
          {d}
        </Text>
      ))}

      <GoldRule />
      <Text style={S.coverNote}>
        NOTE: THIS AGREEMENT WILL BECOME LEGALLY BINDING ONLY WHEN IT HAS BEEN
        SIGNED BY TENANT AND BY OR ON BEHALF OF LANDLORD. IF MOVE-IN FEES ARE
        NOT PAID BY THE CONTRACT START DATE, CONTRACT BECOMES NULL AND VOID.
      </Text>

      <PageFooter page={1} />
    </Page>
  );
}

// ── Utility Setup Page ────────────────────────────────────────────────────────

function UtilityPage({ data }: { data: NCLeaseData }) {
  return (
    <Page size="LETTER" style={S.page}>
      <NavyBand title="UTILITY SETUP INSTRUCTIONS" small />
      <View style={S.ltBlueBar}>
        <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 8.5 }}>
          {data.premises}
        </Text>
      </View>

      <Text style={S.utilHdr}>ELECTRIC</Text>
      <Text style={S.utilBody}>
        <Text style={{ fontFamily: "Helvetica-Bold" }}>Duke Energy</Text> --
        (800) 653-5307 | duke-energy.com{"\n"}Set up service in your name
        effective your move-in date or earlier. Service is required before keys
        are issued.
      </Text>

      <Text style={S.utilHdr}>WATER / SEWER</Text>
      <Text style={S.utilBody}>
        Water at this property is{" "}
        <Text style={{ fontFamily: "Helvetica-Bold" }}>
          sub-metered and billed by Amkor Holdings
        </Text>{" "}
        directly on your ledger (approximately $10–$20/month).{" "}
        <Text style={{ fontFamily: "Helvetica-Bold" }}>
          No separate water account is required.
        </Text>{" "}
        Sewer/septic is included in your rent — no signup needed.
      </Text>

      <Text style={S.utilHdr}>TRASH / RECYCLING</Text>
      <Text style={S.utilBody}>
        Trash pickup is included in your rental — no separate account required.
      </Text>

      <Text style={S.utilHdr}>INTERNET / CABLE</Text>
      <Text style={S.utilBody}>
        Tenants are responsible for arranging their own internet and cable
        service. Contact your preferred provider to schedule installation.
      </Text>

      <GoldRule />

      <Text style={S.body}>
        By signing below, tenant(s) acknowledge receipt of these utility setup
        instructions and understand their responsibilities:
      </Text>

      <SigBlock
        labels={[
          "Manager / Landlord:",
          `Tenant -- ${data.tenant1}:`,
          `Cosigner 1 -- ${data.tenant2}:`,
          `Cosigner 2 -- ${data.tenant3}:`,
        ].filter((l) => !l.endsWith(" -- :"))}
      />

      <PageFooter page={2} />
    </Page>
  );
}

// ── Residential Rental Agreement ──────────────────────────────────────────────

function RRAPage({ data }: { data: NCLeaseData }) {
  const tenants = [data.tenant1, data.tenant2, data.tenant3]
    .filter(Boolean)
    .join(", ");

  return (
    <Page size="LETTER" style={S.page}>
      <NavyBand title="RESIDENTIAL RENTAL AGREEMENT" small />
      <View style={S.ltBlueBar}>
        <Text style={{ fontFamily: "Helvetica-Bold", fontSize: 8.5 }}>
          {data.premises}
        </Text>
      </View>

      {/* Header info table */}
      <View style={S.hdrTable}>
        <View style={S.hdrCell}>
          <Text style={S.hdrLabel}>TENANT(S)</Text>
          <Text style={S.hdrValue}>{tenants}</Text>
        </View>
        <View style={S.hdrCell}>
          <Text style={S.hdrLabel}>LANDLORD</Text>
          <Text style={S.hdrValue}>{data.landlord}</Text>
        </View>
      </View>
      <View style={S.hdrTable}>
        <View style={S.hdrCell}>
          <Text style={S.hdrLabel}>TERM BEGIN</Text>
          <Text style={S.hdrValue}>{data.term_begin}</Text>
        </View>
        <View style={S.hdrCell}>
          <Text style={S.hdrLabel}>TERM END</Text>
          <Text style={S.hdrValue}>{data.term_end}</Text>
        </View>
        <View style={S.hdrCell}>
          <Text style={S.hdrLabel}>MANAGING AGENT</Text>
          <Text style={S.hdrValue}>{data.agent}</Text>
        </View>
      </View>

      {/* Financial summary */}
      <View style={{ marginTop: 6, marginBottom: 8 }}>
        {(
          [
            ["MONTHLY RENT", data.monthly_rent],
            ["LATE FEE", `${data.late_fee_pct} of monthly rent after grace period`],
            ["RETURNED CHECK FEE", data.returned_check],
            ["SECURITY DEPOSIT", data.security_deposit],
            ["MOVE-IN TOTAL", data.movein_total],
          ] as [string, string][]
        ).map(([label, value], i) => (
          <View key={i} style={S.finRow}>
            <Text style={S.finLabel}>{label}</Text>
            <Text
              style={
                i === 4
                  ? { ...S.finValue, fontFamily: "Helvetica-Bold", color: NAVY }
                  : S.finValue
              }
            >
              {value}
            </Text>
          </View>
        ))}
      </View>

      <GoldRule />

      {/* Body sections */}
      <Text style={S.sectionTitle}>1. PAYMENT OF RENT</Text>
      <Text style={S.body}>
        Tenant agrees to pay the monthly rental of{" "}
        <Text style={{ textDecoration: "underline" }}>{data.monthly_rent}</Text>{" "}
        on or before the{" "}
        <Text style={{ textDecoration: "underline" }}>1st</Text> day of each
        month during the term of this lease. Rent shall be paid to Amkor
        Holdings, LLC,{" "}
        <Text style={{ textDecoration: "underline" }}>
          {data.agent_addr}
        </Text>
        , or by the online payment portal as directed by Landlord. The first
        rent payment of{" "}
        <Text style={{ textDecoration: "underline" }}>{data.monthly_rent}</Text>{" "}
        is due on{" "}
        <Text style={{ textDecoration: "underline" }}>{data.first_payment}</Text>.
      </Text>

      <Text style={S.sectionTitle}>2. LATE PAYMENT OF RENT</Text>
      <Text style={S.body}>
        If rent is not received within the grace period, Tenant agrees to pay a
        late fee of{" "}
        <Text style={{ textDecoration: "underline" }}>{data.late_fee_pct}</Text>{" "}
        of the monthly rent. This fee is due immediately upon expiration of the
        grace period and is in addition to — not a substitute for — the full
        rent payment.
      </Text>

      <Text style={S.sectionTitle}>3. RETURNED CHECKS</Text>
      <Text style={S.body}>
        In addition to any bank fees, Tenant shall pay a returned check charge
        of{" "}
        <Text style={{ textDecoration: "underline" }}>{data.returned_check}</Text>{" "}
        for each check returned by the bank for any reason. After one returned
        check, Landlord may require all future payments to be made by certified
        check or money order.
      </Text>

      <PageFooter page={3} />
    </Page>
  );
}

function RRAPage2({ data }: { data: NCLeaseData }) {
  return (
    <Page size="LETTER" style={S.page}>
      <NavyBand title="RESIDENTIAL RENTAL AGREEMENT (continued)" small />

      <Text style={S.sectionTitle}>4. SECURITY DEPOSIT</Text>
      <Text style={S.body}>
        Tenant has deposited with Landlord the sum of{" "}
        <Text style={{ textDecoration: "underline" }}>
          {data.security_deposit}
        </Text>{" "}
        as a security deposit, to be held by Landlord in a trust account at{" "}
        <Text style={{ textDecoration: "underline" }}>{data.deposit_bank}</Text>,{" "}
        <Text style={{ textDecoration: "underline" }}>{data.deposit_addr}</Text>.
        This deposit is not to be applied by Tenant as rent for any month.
        Landlord shall return the deposit, less any lawful deductions, within
        thirty (30) days after the termination of the tenancy and delivery of
        possession. Deductions may include unpaid rent, damages beyond normal
        wear and tear, cleaning fees, and other costs as permitted by North
        Carolina law. A check for the deposit made out to{" "}
        <Text style={{ textDecoration: "underline" }}>{data.tenant1}</Text> will
        be void if not cashed by{" "}
        <Text style={{ textDecoration: "underline" }}>{data.void_date}</Text>.
      </Text>

      <Text style={S.sectionTitle}>5. UTILITIES</Text>
      <Text style={S.body}>
        Tenant shall be responsible for arranging and paying for all utilities
        serving the premises, including electric service. Water at this property
        is sub-metered by Landlord; Tenant agrees to pay a water usage fee
        estimated at{" "}
        <Text style={{ textDecoration: "underline" }}>{data.water_fee}</Text>{" "}
        per month, billed on the ledger. Trash removal and sewer/septic are
        included in rent. Tenant is responsible for arranging internet and cable
        service at their own expense.
      </Text>

      <Text style={S.sectionTitle}>6. LANDLORD'S RIGHT OF ENTRY</Text>
      <Text style={S.body}>
        Landlord reserves the right to enter the premises at any reasonable
        time, upon twenty-four (24) hours advance notice, for the purpose of
        inspecting the premises, making necessary or agreed-upon repairs,
        alterations, or improvements, to supply agreed-upon services, or to
        show the dwelling to prospective or actual purchasers, mortgagees,
        tenants, workmen, or contractors. Landlord may enter without notice in
        cases of emergency.
      </Text>

      <Text style={S.sectionTitle}>7. LEASEHOLD IMPROVEMENTS</Text>
      <Text style={S.body}>
        Tenant shall make no alterations, additions, or improvements to the
        premises without the prior written consent of Landlord. All approved
        alterations shall become the property of Landlord upon termination of
        this lease unless otherwise agreed in writing. Tenant shall restore the
        premises to their original condition upon Landlord's request.
      </Text>

      <Text style={S.sectionTitle}>8. MAINTENANCE</Text>
      <Text style={S.body}>
        Tenant agrees to: keep the premises in a clean and sanitary condition;
        properly dispose of all garbage; keep all plumbing fixtures clean; use
        all appliances and facilities only for their intended purposes; refrain
        from defacing or damaging the premises; and comply with all applicable
        housing and building codes. Tenant shall promptly notify Landlord of any
        defects or dangerous conditions on the premises.
      </Text>

      <Text style={S.sectionTitle}>9. DAMAGES</Text>
      <Text style={S.body}>
        Tenant shall be liable for all damages to the premises and its contents
        caused by Tenant, Tenant's family, guests, or invitees beyond normal
        wear and tear. Tenant shall promptly report all damage to Landlord.
        Repair costs for Tenant-caused damage may be deducted from the security
        deposit and/or billed directly to Tenant.
      </Text>

      <Text style={S.sectionTitle}>10. FIRE OR CASUALTY</Text>
      <Text style={S.body}>
        In the event the premises are destroyed or rendered uninhabitable by
        fire, flood, or other casualty not caused by Tenant's negligence,
        Landlord may at its option terminate this lease or repair the premises.
        If Landlord elects to repair and the premises are uninhabitable during
        repairs, rent shall abate pro rata for the period of uninhabitability.
      </Text>

      <PageFooter page={4} />
    </Page>
  );
}

function RRAPage3({ data }: { data: NCLeaseData }) {
  const tenants = [data.tenant1, data.tenant2, data.tenant3].filter(Boolean);

  return (
    <Page size="LETTER" style={S.page}>
      <NavyBand title="RESIDENTIAL RENTAL AGREEMENT (continued)" small />

      <Text style={S.sectionTitle}>11. SUBLEASING</Text>
      <Text style={S.body}>
        Tenant shall not sublet the premises or any part thereof, nor assign
        this lease or any interest therein, without prior written consent of
        Landlord. Any unauthorized subletting or assignment shall be void and
        shall constitute cause for termination of this lease.
      </Text>

      <Text style={S.sectionTitle}>12. ASSIGNMENT</Text>
      <Text style={S.body}>
        This lease may be assigned by Landlord without consent of Tenant.
        Tenant's obligations under this lease are personal and may not be
        assigned without Landlord's written consent.
      </Text>

      <Text style={S.sectionTitle}>13. ABANDONMENT</Text>
      <Text style={S.body}>
        If Tenant abandons the premises during the term of this lease, Landlord
        may, at its option, terminate this lease and re-let the premises. Any
        personal property left by Tenant after abandonment or termination may be
        disposed of by Landlord in accordance with North Carolina law.
      </Text>

      <Text style={S.sectionTitle}>14. TERMINATION OF TENANCY</Text>
      <Text style={S.body}>
        At the expiration of the lease term, Tenant shall vacate and surrender
        the premises in good condition, reasonable wear and tear excepted.
        Failure to vacate may result in Tenant being treated as a holdover
        tenant, subject to legal proceedings. Written notice of non-renewal must
        be provided at least thirty (30) days before the expiration of the
        lease.
      </Text>

      <Text style={S.sectionTitle}>
        15. LEAD-BASED PAINT DISCLOSURE (Pre-1978 Housing)
      </Text>
      <Text style={S.body}>
        If the premises were built before 1978, Landlord discloses any known
        information on lead-based paint and lead-based paint hazards in the
        premises. Tenant has received the EPA pamphlet "Protect Your Family from
        Lead in Your Home." Tenant acknowledges this disclosure.
      </Text>

      <Text style={S.sectionTitle}>16. HOLD HARMLESS</Text>
      <Text style={S.body}>
        Tenant agrees to hold Landlord harmless from any and all claims,
        actions, damages, liability, and expense in connection with loss of life,
        personal injury, or damage to property arising from or out of any
        occurrence in, upon, or at the premises, or the occupancy or use by
        Tenant of the premises or any part thereof.
      </Text>

      <Text style={S.sectionTitle}>17. LANDLORD'S TITLE</Text>
      <Text style={S.body}>
        Tenant's right to quiet enjoyment of the premises is conditioned upon
        Tenant's performance of all obligations under this lease. Nothing in
        this lease shall be construed to give Tenant any right to encumber
        Landlord's interest in the property.
      </Text>

      <Text style={S.sectionTitle}>18. MISCELLANEOUS</Text>
      <Text style={S.body}>
        This lease constitutes the entire agreement between the parties. Any
        oral or written representations not contained herein are expressly
        disavowed. This lease shall be governed by the laws of the State of
        North Carolina. If any provision of this lease is found to be
        unenforceable, the remaining provisions shall remain in full force and
        effect. Time is of the essence of this agreement.
      </Text>

      <Text style={S.sectionTitle}>19. ADDITIONAL TERMS</Text>
      <Text style={S.body}>
        Managing Agent: {data.agent} | {data.agent_addr} | {data.agent_phone} |{" "}
        {data.agent_email}. All notices shall be delivered to the managing
        agent at the address above.
      </Text>

      <GoldRule />

      <SigBlock
        labels={[
          "Manager / Landlord:",
          `Tenant — ${data.tenant1}:`,
          ...tenants.slice(1).map((t, i) => `Cosigner ${i + 1} — ${t}:`),
        ]}
      />

      <PageFooter page={5} />
    </Page>
  );
}

// ── Main Document ─────────────────────────────────────────────────────────────

export function NCLeaseDocument({ data }: { data: NCLeaseData }) {
  return (
    <Document
      title={`Lease Agreement — ${data.premises}`}
      author="Amkor Holdings, LLC"
    >
      <CoverPage data={data} />
      <UtilityPage data={data} />
      <RRAPage data={data} />
      <RRAPage2 data={data} />
      <RRAPage3 data={data} />
    </Document>
  );
}

// ── Helper: build NCLeaseData from DB lease object ────────────────────────────

export function leaseDataFromDb(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  lease: any,
  overrides?: Partial<NCLeaseData>
): NCLeaseData {
  // Extract tenant names (sorted: primary first)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lts: any[] = lease.lease_tenants ?? [];
  lts.sort((a: any) => (a.is_primary ? -1 : 1));
  const tenantNames = lts.map(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (lt: any) =>
      `${lt.tenants?.first_name ?? ""} ${lt.tenants?.last_name ?? ""}`.trim()
  );

  const fmtDate = (d: string | null | undefined) => {
    if (!d) return "";
    const [y, m, day] = d.split("-");
    return `${m}/${day}/${y}`;
  };
  const fmtMoney = (n: number | string | null | undefined) => {
    if (n === null || n === undefined) return "$0.00";
    const val = typeof n === "string" ? parseFloat(n) : n;
    return `$${val.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  };

  const rent = parseFloat(lease.rent_amount ?? 0);
  const deposit = parseFloat(lease.deposit_amount ?? 0);
  // movein = rent + deposit (no prorated)
  const movein = rent + deposit;

  return {
    tenant1: tenantNames[0] ?? "",
    tenant2: tenantNames[1] ?? "",
    tenant3: tenantNames[2] ?? "",
    landlord: AMKOR_DEFAULTS.landlord,
    agent: AMKOR_DEFAULTS.agent,
    agent_addr: AMKOR_DEFAULTS.agent_addr,
    agent_phone: AMKOR_DEFAULTS.agent_phone,
    agent_email: AMKOR_DEFAULTS.agent_email,
    premises:
      lease.units?.properties?.name && lease.units?.unit_number
        ? `${lease.units.properties.address ?? lease.units.properties.name}, Unit #${lease.units.unit_number}`
        : (lease.units?.properties?.name ?? ""),
    term_begin: fmtDate(lease.start_date),
    term_end: fmtDate(lease.end_date ?? ""),
    monthly_rent: fmtMoney(lease.rent_amount),
    late_fee_pct:
      lease.late_fee_type === "pct"
        ? `${lease.late_fee_amount}%`
        : AMKOR_DEFAULTS.late_fee_pct,
    returned_check: AMKOR_DEFAULTS.returned_check,
    security_deposit: fmtMoney(lease.deposit_amount),
    movein_total: fmtMoney(movein),
    deposit_bank: AMKOR_DEFAULTS.deposit_bank,
    deposit_addr: AMKOR_DEFAULTS.deposit_addr,
    void_date: fmtDate(lease.start_date),
    water_fee: AMKOR_DEFAULTS.water_fee,
    first_payment: fmtDate(lease.start_date),
    ...overrides,
  };
}
