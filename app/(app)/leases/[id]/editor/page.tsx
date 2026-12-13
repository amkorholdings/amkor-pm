import { notFound } from "next/navigation";
import { requireStaff } from "@/lib/auth";
import { leaseDataFromDb } from "@/lib/nc-lease-pdf";
import { LeaseEditorClient } from "./editor-client";

export default async function LeaseEditorPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { sb } = await requireStaff();

  const { data: lease, error } = await sb
    .from("leases")
    .select(`
      *,
      units(
        unit_number,
        properties(name, address)
      ),
      lease_tenants(
        is_primary,
        tenants(first_name, last_name, email)
      )
    `)
    .eq("id", id)
    .single();

  if (error || !lease) notFound();

  const initialData = leaseDataFromDb(lease);

  // Build signer list from lease_tenants
  const signers = (lease.lease_tenants ?? []).map((lt: {
    tenants: { first_name: string; last_name: string; email: string } | null;
    is_primary: boolean;
  }) => ({
    name: `${lt.tenants?.first_name ?? ""} ${lt.tenants?.last_name ?? ""}`.trim(),
    email: lt.tenants?.email ?? "",
    role: lt.is_primary ? "Tenant" : "Cosigner",
  }));

  return (
    <LeaseEditorClient
      leaseId={id}
      initialData={initialData}
      signers={signers}
    />
  );
}
