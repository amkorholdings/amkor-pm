import Link from "next/link";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { fromCents } from "@/lib/fees";
import { Badge, Flash, Stat } from "@/components/ui";
import { t, tenantLang, ordinal } from "@/lib/portal-i18n";
import { methodLabel } from "@/lib/autopay";

export default async function Portal({ searchParams }: { searchParams: Promise<{ message?: string; error?: string }> }) {
  const { message, error } = await searchParams;
  const { sb, tenantId } = await requireTenant();
  const { data: tenant } = await sb.from("tenants").select("first_name, last_name, email, phone").eq("id", tenantId).single();
  const { data: lts } = await sb.from("lease_tenants")
    .select("leases(id, status, start_date, end_date, rent_amount, rent_due_day, rent_frequency, insurance_expires_on, units(id, unit_number, properties(name, address_line1, city, state)))")
    .eq("tenant_id", tenantId);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const leases = (lts ?? []).map((x: any) => x.leases).filter(Boolean)
    .sort((a, b) => (a.status === "ended" ? 1 : 0) - (b.status === "ended" ? 1 : 0));
  const ids = leases.map((l) => l.id);
  const [{ data: bals }, { data: pending }] = ids.length
    ? await Promise.all([
        sb.from("lease_balances").select("*").in("lease_id", ids),
        sb.from("portal_checkouts").select("lease_id, base_cents, fee_cents, method, created_at").in("lease_id", ids).eq("status", "processing"),
      ])
    : [{ data: [] }, { data: [] }];
  const lang = await tenantLang(sb, tenantId);
  const [{ data: enrollments }, { count: openMaint }, { data: docCounts }] = ids.length
    ? await Promise.all([
        sb.from("autopay_enrollments").select("lease_id, mode, fixed_amount, run_day, next_run_on, payment_methods(type, brand, bank_name, last4)").in("lease_id", ids).eq("active", true),
        sb.from("maintenance_requests").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).not("status", "in", "(done,cancelled)"),
        sb.from("lease_documents").select("lease_id").in("lease_id", ids),
      ])
    : [{ data: [] }, { count: 0 }, { data: [] }];
  type Enr = { lease_id: string; mode: "balance" | "fixed"; fixed_amount: number | null; run_day: number; next_run_on: string | null; payment_methods: { type: "card" | "us_bank_account"; brand: string | null; bank_name: string | null; last4: string | null } | null };
  const autopay = new Map(((enrollments ?? []) as unknown as Enr[]).map((e) => [e.lease_id, e]));
  const nDocs = (docCounts ?? []).length;
  const todayIso = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const balance = new Map((bals ?? []).map((b) => [b.lease_id, b]));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="h1">{t(lang, "home.hi")} {tenant?.first_name}</h1>
        <div className="text-sm text-slate-500">{[tenant?.phone, tenant?.email].filter(Boolean).join(" · ")}</div>
      </div>
      <Flash message={message} error={error} />
      {leases.length === 0 && <div className="card text-sm text-slate-600">No lease is linked to your account yet. Contact your property manager.</div>}
      {leases.map((l) => {
        const b = balance.get(l.id);
        const p = (pending ?? []).filter((x) => x.lease_id === l.id);
        const owes = Number(b?.balance ?? 0);
        const ap = autopay.get(l.id);
        const insState = !l.insurance_expires_on ? "missing" : l.insurance_expires_on < todayIso ? "expired" : "ok";
        return (
          <div key={l.id} className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="text-lg font-semibold">{l.units.properties.name} #{l.units.unit_number} <Badge value={l.status} /></div>
                <div className="text-sm text-slate-500">
                  {l.units.properties.address_line1 ? `${l.units.properties.address_line1}, ` : ""}{l.units.properties.city}, {l.units.properties.state}
                  {" · "}Rent {money(l.rent_amount)}{l.rent_frequency === "yearly" ? " a year," : l.rent_frequency === "quarterly" ? " a quarter," : ""} due on the {l.rent_due_day}{l.rent_due_day === 1 ? "st" : "th"}
                </div>
              </div>
              {l.status !== "ended" && (
                <Link href={`/portal/pay?lease=${l.id}`} className="btn">{t(lang, "btn.pay")}</Link>
              )}
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <Stat label={t(lang, "home.balance")} value={<span className={owes > 0 ? "text-red-700" : owes < 0 ? "text-emerald-700" : ""}>{owes < 0 ? `${money(-owes)} credit` : money(owes)}</span>} />
              <Stat label={t(lang, "home.pastDue")} value={money(b?.past_due)} sub={b?.oldest_unpaid_due ? `since ${date(b.oldest_unpaid_due)}` : undefined} />
              <Stat label={t(lang, "home.lastPayment")} value={date(b?.last_payment_date)} />
            </div>
            {l.status === "draft" && (
              <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                <div className="font-medium">{t(lang, "home.draft")}</div>
                <div>{t(lang, "home.draftCharges")}</div>
              </div>
            )}
            {l.status !== "ended" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-slate-200 p-3 text-sm">
                  {ap ? (
                    <>
                      <div className="font-medium text-emerald-800">{t(lang, "home.autopayOn")}</div>
                      <div className="text-slate-600">
                        {ap.mode === "fixed" ? money(ap.fixed_amount) : lang === "es" ? "Saldo pendiente" : "Balance due"} · {lang === "es" ? "el" : "on the"} {ordinal(ap.run_day)}
                        {ap.payment_methods ? ` · ${methodLabel(ap.payment_methods)}` : ""}
                      </div>
                      <Link href="/portal/autopay" className="link text-xs">{lang === "es" ? "Administrar" : "Manage"}</Link>
                    </>
                  ) : (
                    <>
                      <div className="font-medium text-slate-700">{t(lang, "home.autopayOff")}</div>
                      <Link href="/portal/autopay" className="btn-ghost mt-1 inline-block">{t(lang, "btn.autopay")}</Link>
                    </>
                  )}
                </div>
                <div className={`rounded-lg border p-3 text-sm ${insState === "ok" ? "border-slate-200" : "border-red-200 bg-red-50"}`}>
                  {insState === "missing" && <div className="font-medium text-red-700">{t(lang, "home.insMissing")}</div>}
                  {insState === "expired" && <div className="font-medium text-red-700">{t(lang, "home.insExpired")} {date(l.insurance_expires_on)}</div>}
                  {insState === "ok" && <div className="font-medium text-emerald-800">{t(lang, "home.insExpires")} {date(l.insurance_expires_on)}</div>}
                  <Link href="/portal/documents" className="link text-xs">{lang === "es" ? "Subir comprobante" : "Upload proof"}</Link>
                </div>
              </div>
            )}
            {p.length > 0 && (
              <div className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900">
                {p.map((x, i) => (
                  <div key={i}>Bank payment of ${fromCents(x.base_cents)} started {date(x.created_at)} is processing (bank payments take 3–5 business days to clear). It will show on your ledger once it clears.</div>
                ))}
              </div>
            )}
            <Link href={`/portal/ledger?lease=${l.id}`} className="link text-sm">{t(lang, "home.ledger")}</Link>
          </div>
        );
      })}
      {leases.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Link href="/portal/maintenance" className="card block hover:border-emerald-600">
            <div className="label">{t(lang, "home.openMaint")}</div>
            <div className="text-2xl font-semibold">{openMaint ?? 0}</div>
          </Link>
          <Link href="/portal/documents" className="card block hover:border-emerald-600">
            <div className="label">{t(lang, "home.documents")}</div>
            <div className="text-2xl font-semibold">{nDocs}</div>
          </Link>
        </div>
      )}
      <div className="text-center text-xs text-slate-400">{t(lang, "home.questions")}</div>
    </div>
  );
}
