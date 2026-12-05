import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTenant } from "@/lib/auth";
import { money, date } from "@/lib/format";
import { METHODS } from "@/components/ui";
import { methodLabel } from "@/lib/autopay";
import PrintButton from "./print-button";

type P = {
  id: string; amount: number; payment_date: string; method: string; reference: string | null; processor_fee: number;
  stripe_payment_intent_id: string | null; returned_at: string | null; source: string;
  leases: { units: { unit_number: string; properties: { name: string; address_line1: string | null; city: string | null; state: string | null } } } | null;
};

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { sb, tenantId } = await requireTenant();
  // RLS: a payment on someone else's lease comes back empty.
  const { data: p } = await sb.from("payments").select("id, amount, payment_date, method, reference, processor_fee, stripe_payment_intent_id, returned_at, source, leases(units(unit_number, properties(name, address_line1, city, state)))")
    .eq("id", id).is("voided_at", null).returns<P[]>().maybeSingle();
  if (!p) notFound();
  const [{ data: s }, { data: t }] = await Promise.all([
    sb.from("settings").select("company_name, contact_phone, contact_email").eq("id", 1).single(),
    sb.from("tenants").select("first_name, last_name").eq("id", tenantId).single(),
  ]);
  let last4: string | null = null;
  if (p.stripe_payment_intent_id) {
    const { data: run } = await sb.from("autopay_runs").select("autopay_enrollments(payment_methods(type, brand, bank_name, last4))").eq("stripe_payment_intent_id", p.stripe_payment_intent_id).maybeSingle();
    const pm = (run as unknown as { autopay_enrollments: { payment_methods: Parameters<typeof methodLabel>[0] | null } | null } | null)?.autopay_enrollments?.payment_methods;
    if (pm) last4 = methodLabel(pm);
  }
  const unit = p.leases?.units;
  const method = METHODS.find((x) => x[0] === p.method)?.[1] ?? p.method;
  return (
    <div className="mx-auto max-w-lg space-y-4">
      <Link href="/portal/payments" className="link text-sm print:hidden">← Payments</Link>
      <div className="card space-y-4">
        <div>
          <div className="text-lg font-bold">{s?.company_name ?? "Amkor Holdings, LLC"}</div>
          <div className="text-xs text-slate-500">{[s?.contact_phone, s?.contact_email].filter(Boolean).join(" · ")}</div>
        </div>
        <div className="h2">Payment receipt{p.returned_at ? " — RETURNED" : ""}</div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-slate-500">Confirmation</dt><dd className="font-mono">{p.id.slice(0, 8).toUpperCase()}</dd>
          <dt className="text-slate-500">Date</dt><dd>{date(p.payment_date)}</dd>
          <dt className="text-slate-500">Resident</dt><dd>{t ? `${t.first_name} ${t.last_name}`.trim() : ""}</dd>
          {unit && <><dt className="text-slate-500">Property</dt><dd>{unit.properties.name} #{unit.unit_number}{unit.properties.address_line1 ? ` — ${unit.properties.address_line1}, ${unit.properties.city ?? ""} ${unit.properties.state ?? ""}` : ""}</dd></>}
          <dt className="text-slate-500">Method</dt><dd>{method}{last4 ? ` (${last4})` : ""}</dd>
          {p.reference && <><dt className="text-slate-500">Reference</dt><dd className="break-all">{p.reference}</dd></>}
          <dt className="text-slate-500">Amount applied to account</dt><dd className="font-semibold">{money(p.amount)}</dd>
          {Number(p.processor_fee) > 0 && <><dt className="text-slate-500">Convenience fee</dt><dd>{money(p.processor_fee)}</dd>
            <dt className="text-slate-500">Total charged</dt><dd className="font-semibold">{money(Number(p.amount) + Number(p.processor_fee))}</dd></>}
        </dl>
        {p.returned_at && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">This payment was returned on {date(p.returned_at)} and is no longer applied to your account.</p>}
      </div>
      <PrintButton />
    </div>
  );
}
