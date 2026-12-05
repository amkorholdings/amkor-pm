/** Inbox: one conversation per person (prospect, applicant, tenant, vendor), newest activity first. */

export type InboxThread = {
  thread_key: string; person_kind: string; prospect_id: string | null; tenant_id: string | null; vendor_id: string | null;
  display_name: string | null; phone: string | null; email: string | null; channels: string[]; sources: string[];
  last_activity_at: string | null; last_inbound_at: string | null; last_outbound_at: string | null;
  last_preview: string | null; last_channel: string | null; last_direction: string | null; last_agent: string | null;
  unread_count: number; needs_you: boolean; needs_you_reason: string | null; priority: string;
  first_flagged_at: string | null; notified_at: string | null; seen_at: string | null; replied_at: string | null;
  done_at: string | null; snoozed_until: string | null; summary: string | null; next_step: string | null; summary_at: string | null;
  is_new: boolean;
  applicant_id: string | null; lead_stage: string | null; income_verification: string | null; bank_statements_received: boolean | null;
  showing_status: string | null; showing_datetime: string | null; desired_unit: string | null; prospect_next_action: string | null;
  pm_status: string | null; verbally_qualified: boolean | null; monthly_household_income: number | null;
  id_verification_status: string | null; lead_source: string | null;
};

export const KIND_LABEL: Record<string, string> = {
  prospect: "Prospect", applicant: "Applicant", past_applicant: "Past applicant", tenant: "Tenant", vendor: "Vendor", unknown: "New contact",
};
export const KIND_TONE: Record<string, string> = {
  prospect: "bg-sky-100 text-sky-800", applicant: "bg-indigo-100 text-indigo-800", past_applicant: "bg-slate-100 text-slate-600",
  tenant: "bg-emerald-100 text-emerald-800", vendor: "bg-amber-100 text-amber-800", unknown: "bg-slate-100 text-slate-700",
};
export const CHANNEL_LABEL: Record<string, string> = { sms: "Text", call: "Call", voicemail: "Voicemail", email: "Email", webchat: "Web chat", note: "Note", facebook: "Facebook" };

export const fmtPhone = (p: string | null | undefined) => p && p.length === 11 ? `(${p.slice(1, 4)}) ${p.slice(4, 7)}-${p.slice(7)}` : p ?? "";
export const threadName = (t: Pick<InboxThread, "display_name" | "phone" | "email" | "thread_key">) => t.display_name || fmtPhone(t.phone) || t.email || t.thread_key;

/** Short "2m / 3h / Dec 4" stamp like an email list. */
export function ago(iso: string | null | undefined) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
}

/** Leasing pipeline steps, in order, with where this person is. Drives the progress bar on the thread. */
export type Step = { key: string; label: string; state: "done" | "current" | "todo" | "blocked" };
export function pipelineSteps(t: InboxThread): Step[] | null {
  if (!["prospect", "applicant", "past_applicant"].includes(t.person_kind)) return null;
  const stage = (t.lead_stage ?? "").toLowerCase();
  const income = (t.income_verification ?? "").toUpperCase();
  const idv = (t.id_verification_status ?? "").toUpperCase();
  const show = (t.showing_status ?? "").toUpperCase();
  const declined = /declin|not qualif|not_approved|denied/.test(stage) || income === "NOT_APPROVED" || t.pm_status === "declined";
  const done = {
    inquiry: true,
    qualified: !!t.verbally_qualified || Number(t.monthly_household_income) > 0 || !!t.bank_statements_received || income === "APPROVED",
    docs: !!t.bank_statements_received || income === "APPROVED" || /voucher|award/.test(stage),
    income: income === "APPROVED",
    id: /VERIFIED|APPROVED/.test(idv) && !/NOT/.test(idv),
    showing: /DONE|COMPLETE|SHOWN|SCHEDULED/.test(show) || !!t.showing_datetime,
    application: /applic|approved|lease|move/.test(stage) || t.pm_status === "approved",
    approved: t.pm_status === "approved" || /approved|lease|move/.test(stage),
    lease: /lease signed|moved in|move-in key/.test(stage),
  } as Record<string, boolean>;
  const order: [string, string][] = [
    ["inquiry", "Inquiry"], ["qualified", "Income stated"], ["docs", "Docs in"], ["income", "Income OK"], ["id", "ID OK"],
    ["showing", "Showing"], ["application", "Application"], ["approved", "Approved"], ["lease", "Lease signed"],
  ];
  let currentSet = false;
  return order.map(([key, label]) => {
    if (done[key]) return { key, label, state: "done" as const };
    if (!currentSet) { currentSet = true; return { key, label, state: declined ? "blocked" as const : "current" as const }; }
    return { key, label, state: "todo" as const };
  });
}

/** Plain-language next step when the agents have not written one. */
export function suggestedNextStep(t: InboxThread): string | null {
  if (t.next_step) return t.next_step;
  if (t.prospect_next_action) return t.prospect_next_action;
  const cur = pipelineSteps(t)?.find((s) => s.state === "current" || s.state === "blocked");
  if (!cur) return null;
  const hint: Record<string, string> = {
    qualified: "Get their monthly household income (verbal qualification).",
    docs: "Get 3 months of full PDF bank statements (or the voucher award letter).",
    income: "Veronica finishes income verification.",
    id: "They complete the ID verification form.",
    showing: "Schedule the self-guided showing (April sends the lockbox code).",
    application: "Send the application link.",
    approved: "Review the file and approve or decline.",
    lease: "Generate the lease and send it for signing.",
  };
  return cur.state === "blocked" ? "Stopped: declined or not qualified." : hint[cur.key] ?? null;
}
