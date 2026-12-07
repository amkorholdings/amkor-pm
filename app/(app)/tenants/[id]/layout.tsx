import { requireStaff } from "@/lib/auth";
import { personFile } from "@/lib/review";
import { PersonFilePanel } from "@/components/review-file";

/** Adds "Your decisions & documents" (review-link answers, income report, applications) under the tenant page. */
export default async function TenantFileLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { sb } = await requireStaff();
  const { data: t } = await sb.from("tenants").select("id, phone").eq("id", id).maybeSingle();
  const file = t ? await personFile(sb, { phone: t.phone, tenant_id: t.id }).catch(() => null) : null;
  return (
    <>
      {children}
      {file ? <div className="mt-6"><PersonFilePanel file={file} /></div> : null}
    </>
  );
}
