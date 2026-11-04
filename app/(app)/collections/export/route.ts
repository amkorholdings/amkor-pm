import { requireStaff } from "@/lib/auth";

export async function GET() {
  const { sb } = await requireStaff();
  const { data } = await sb.from("collections").select("*").order("past_due", { ascending: false });
  const cols = ["tenant_names", "property_name", "unit_number", "phones", "emails", "languages", "past_due", "balance", "days_late", "oldest_unpaid_due", "last_payment_date", "rent_amount", "collection_stage", "promise_date", "collection_note", "lease_id"];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = [cols.join(","), ...(data ?? []).map((r) => cols.map((c) => esc((r as Record<string, unknown>)[c])).join(","))].join("\n");
  return new Response(csv, { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename="collections-${new Date().toISOString().slice(0, 10)}.csv"` } });
}
