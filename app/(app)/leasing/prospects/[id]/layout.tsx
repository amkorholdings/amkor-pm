import { requireStaff } from "@/lib/auth";
import { personFile } from "@/lib/review";
import { PersonFilePanel } from "@/components/review-file";

/** Adds "Your decisions & documents" (review-link answers, income report, applications) under the applicant page. */
export default async function ProspectFileLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { sb } = await requireStaff();
  const { data: p } = await sb.from("prospects").select("id, phone, tenant_id").eq("id", id).maybeSingle();
  const file = p ? await personFile(sb, { phone: p.phone, prospect_id: p.id, tenant_id: p.tenant_id }).catch(() => null) : null;
  return (
    <>
      {children}
      {file ? <div className="mt-6"><PersonFilePanel file={file} /></div> : null}
    </>
  );
}
