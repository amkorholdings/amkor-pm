import "server-only";
import { supabaseAdmin } from "./supabase/admin";

export const DOC_KINDS = ["lease", "addendum", "insurance", "notice", "move_in", "move_out", "other"] as const;
export type DocKind = (typeof DOC_KINDS)[number];
export const DOC_KIND_LABEL: Record<DocKind, string> = {
  lease: "Lease", addendum: "Addendum", insurance: "Renters insurance", notice: "Notice", move_in: "Move-in", move_out: "Move-out", other: "Other",
};
export type Bucket = "lease-documents" | "maintenance-photos";

export type UploadedFile = { path: string; name: string; mime: string; size: number };

/**
 * Validates the JSON the DirectUpload component posts. Every path must live in `<folder>/<uuid>.<ext>` — the folder is the
 * caller's own tenant id, so a user can never attach somebody else's file.
 */
export function parseUploads(raw: FormDataEntryValue | null, folder: string, max = 10, sub?: string): UploadedFile[] {
  let list: unknown;
  try { list = JSON.parse(String(raw ?? "[]")); } catch { return []; }
  if (!Array.isArray(list)) return [];
  const re = new RegExp(`^${folder.replace(/[^a-zA-Z0-9-]/g, "")}/${sub ? `${sub.replace(/[^a-zA-Z0-9-]/g, "")}/` : ""}[0-9a-f-]{36}\\.[a-z0-9]{1,5}$`);
  const out: UploadedFile[] = [];
  for (const f of list.slice(0, max)) {
    const o = f as Partial<UploadedFile>;
    if (typeof o.path !== "string" || !re.test(o.path)) continue;
    out.push({ path: o.path, name: String(o.name ?? "file").slice(0, 200), mime: String(o.mime ?? "application/octet-stream").slice(0, 100), size: Math.max(0, Number(o.size) || 0) });
  }
  return out;
}

/** Short-lived signed link for a private object. Returns null if the object is missing. */
export async function signedUrl(bucket: Bucket, path: string, seconds = 600): Promise<string | null> {
  const { data } = await supabaseAdmin().storage.from(bucket).createSignedUrl(path, seconds);
  return data?.signedUrl ?? null;
}

export type InsuranceState = "missing" | "expired" | "ok";
export const insuranceState = (expiresOn: string | null | undefined, todayIso: string): InsuranceState =>
  !expiresOn ? "missing" : expiresOn < todayIso ? "expired" : "ok";

export const INSURANCE_MIMES = ["application/pdf", "image/jpeg", "image/png"];
