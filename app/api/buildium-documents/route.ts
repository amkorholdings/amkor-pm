import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export interface BuildiumDoc {
  path: string;        // "buildium/14152/12345.pdf"
  name: string;        // filename without extension
  size: number;
  buildiumId: string;
  tenants: string;
  property: string;
  unit: string;
  state: string;       // "NC" or "OR"
}

interface BuildiumGroup {
  property: string;
  unit: string;
  tenants: string;
  state: string;
  buildiumId: string;
  docs: BuildiumDoc[];
}

export async function GET() {
  try {
    const sb = supabaseAdmin();

    // ── 1. List all objects under buildium/ prefix ───────────────────────────
    const { data: objects, error: listErr } = await sb.storage
      .from("lease-documents")
      .list("buildium", { limit: 2000, offset: 0 });

    if (listErr) {
      return NextResponse.json({ error: listErr.message }, { status: 500 });
    }

    // Each object at this level is a folder (buildium id)
    const buildiumFolders = (objects ?? [])
      .filter((o) => !o.id) // folders have no id
      .map((o) => o.name);

    if (buildiumFolders.length === 0) {
      return NextResponse.json({ groups: [] });
    }

    // ── 2. Get metadata for each buildium id from DB ─────────────────────────
    const { data: leaseMeta, error: metaErr } = await sb
      .from("leases")
      .select(`
        id,
        buildium_id,
        units(
          unit_number,
          properties(name, state)
        ),
        lease_tenants(
          is_primary,
          tenants(first_name, last_name)
        )
      `)
      .in("buildium_id", buildiumFolders)
      .order("buildium_id");

    if (metaErr) {
      console.error("leases meta error:", metaErr.message);
    }

    // Build lookup: buildiumId → { property, unit, state, tenants }
    type MetaRow = {
      buildium_id: string;
      units: { unit_number: string; properties: { name: string; state: string } } | null;
      lease_tenants: Array<{ is_primary: boolean; tenants: { first_name: string; last_name: string } | null }>;
    };

    const metaMap: Record<string, { property: string; unit: string; state: string; tenants: string }> = {};
    for (const row of (leaseMeta ?? []) as unknown as MetaRow[]) {
      const bid = row.buildium_id;
      if (!bid) continue;
      const propName = row.units?.properties?.name ?? "Unknown Property";
      const unitNum = row.units?.unit_number ?? "";
      const stateCode = row.units?.properties?.state ?? "NC";
      const tenantNames = (row.lease_tenants ?? [])
        .sort((a, b) => (b.is_primary ? 1 : 0) - (a.is_primary ? 1 : 0))
        .map((lt) => lt.tenants ? `${lt.tenants.first_name} ${lt.tenants.last_name}`.trim() : "")
        .filter(Boolean)
        .join(", ");
      metaMap[bid] = { property: propName, unit: unitNum, state: stateCode, tenants: tenantNames };
    }

    // ── 3. For each folder, list its files ───────────────────────────────────
    const groups: BuildiumGroup[] = [];

    // Process in batches to avoid too many requests
    for (const folderId of buildiumFolders) {
      const { data: files } = await sb.storage
        .from("lease-documents")
        .list(`buildium/${folderId}`, { limit: 200 });

      const fileList = (files ?? []).filter((f) => f.id && f.name.endsWith(".pdf"));
      if (fileList.length === 0) continue;

      const meta = metaMap[folderId] ?? {
        property: `Buildium Lease ${folderId}`,
        unit: "",
        state: "NC",
        tenants: "Unknown",
      };

      const docs: BuildiumDoc[] = fileList.map((f) => ({
        path: `buildium/${folderId}/${f.name}`,
        name: f.name.replace(/\.pdf$/i, ""),
        size: f.metadata?.size ?? 0,
        buildiumId: folderId,
        tenants: meta.tenants,
        property: meta.property,
        unit: meta.unit,
        state: meta.state,
      }));

      // Sort largest (most likely the main lease) first
      docs.sort((a, b) => b.size - a.size);

      groups.push({
        property: meta.property,
        unit: meta.unit,
        tenants: meta.tenants,
        state: meta.state,
        buildiumId: folderId,
        docs,
      });
    }

    // Sort groups: NC first, then by property name
    groups.sort((a, b) => {
      if (a.state !== b.state) return a.state < b.state ? -1 : 1;
      return a.property.localeCompare(b.property);
    });

    return NextResponse.json({ groups });
  } catch (err) {
    console.error("buildium-documents error:", err);
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
