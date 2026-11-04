import "server-only";
import { supabaseAdmin } from "./supabase/admin";
import { audit } from "./audit";
import { listRecords, getRecord, makeConfigured, APPLICANTS_STORE, OPS_LOG_STORE } from "./make";
import { upsertApplicants } from "./prospects";

/** Pulls the Make applicant datastore into `prospects` and the `shared-kb` record into `kb_entries`. */
export async function syncMake(): Promise<Record<string, unknown>> {
  if (!makeConfigured()) return { skipped: "MAKE_API_TOKEN not set" };
  const db = supabaseAdmin();
  const out: Record<string, unknown> = {};
  try {
    const records = await listRecords(APPLICANTS_STORE);
    out.applicants = await upsertApplicants(records.map((r) => ({ key: r.key, ...r.data })));
  } catch (e) { out.applicants = { error: (e as Error).message }; }

  try {
    const rec = await getRecord(OPS_LOG_STORE, "shared-kb");
    const body = String(rec?.data?.response ?? "");
    const { data: cur } = await db.from("kb_entries").select("id, body, version, updated_at, pushed_at").eq("key", "shared-kb").maybeSingle();
    if (rec && body && cur && body !== cur.body) {
      const oursNewerUnpushed = cur.pushed_at && new Date(cur.updated_at) > new Date(cur.pushed_at);
      if (!oursNewerUnpushed) {
        await db.from("kb_versions").insert({ entry_id: cur.id, version: cur.version, body: cur.body, saved_by: "make-sync", note: "before pulling the Make copy" });
        await db.from("kb_entries").update({ body, version: cur.version + 1, updated_at: new Date().toISOString(), updated_by: "make-sync", pushed_at: new Date().toISOString(), push_note: "pulled from Make" }).eq("id", cur.id);
        out.kb = { pulled: true, length: body.length, version: cur.version + 1 };
      } else out.kb = { pulled: false, reason: "local edit not yet pushed" };
    } else out.kb = { pulled: false, reason: !rec ? "no shared-kb record" : "unchanged" };
  } catch (e) { out.kb = { error: (e as Error).message }; }

  await audit("system", "make.sync", undefined, null, out);
  return out;
}
