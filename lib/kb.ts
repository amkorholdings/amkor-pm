import type { SupabaseClient } from "@supabase/supabase-js";
import { makeConfigured, patchRecord, OPS_LOG_STORE } from "./make";

export type SaveKbResult =
  | { ok: true; id: string; key: string; version: number; push: "ok" | "skipped" | string }
  | { ok: false; error: string };

/**
 * Saves a knowledge-base entry with versioning: the OLD body goes to kb_versions (at its old version number),
 * then the entry is updated to version+1. When `push` is true and settings.make_kb_webhook is set, the new body is
 * POSTed to Make and pushed_at / push_note are recorded.
 * `sb` is the caller's client (RLS client from a server action, admin client from an API route).
 */
export async function saveKb(o: {
  sb: SupabaseClient; key: string; body: string; title?: string | null; note?: string | null; by: string; push: boolean;
}): Promise<SaveKbResult> {
  const { sb, key, body, note, by, push } = o;
  const { data: cur, error: e0 } = await sb.from("kb_entries").select("*").eq("key", key).maybeSingle();
  if (e0) return { ok: false, error: e0.message };

  let id: string; let version: number; let title: string;
  const now = new Date().toISOString();
  if (!cur) {
    title = o.title?.trim() || key;
    const { data: ins, error } = await sb.from("kb_entries")
      .insert({ key, title, body, version: 1, updated_at: now, updated_by: by }).select("id").single();
    if (error) return { ok: false, error: error.message };
    id = ins.id; version = 1;
  } else {
    const { error: e1 } = await sb.from("kb_versions").insert({ entry_id: cur.id, version: cur.version, body: cur.body, saved_by: by, note: note ?? null });
    if (e1) return { ok: false, error: e1.message };
    title = o.title?.trim() || cur.title;
    version = cur.version + 1;
    const { data: upd, error: e2 } = await sb.from("kb_entries")
      .update({ title, body, version, updated_at: now, updated_by: by }).eq("id", cur.id).eq("version", cur.version).select("id");
    if (e2) return { ok: false, error: e2.message };
    if (!upd?.length) return { ok: false, error: "Someone else saved this entry first. Reload and try again." };
    id = cur.id;
  }

  let pushNote: "ok" | "skipped" | string = "skipped";
  if (push) {
    const { data: st } = await sb.from("settings").select("make_kb_webhook").eq("id", 1).single();
    const hook = (st?.make_kb_webhook ?? "").trim();
    if (makeConfigured()) {
      // Direct write to the Make ops-log record the agents read (step = key, response = body).
      try { await patchRecord(OPS_LOG_STORE, key, { step: key, response: body }); pushNote = "ok"; }
      catch (e) { pushNote = e instanceof Error ? e.message : "push failed"; }
      await sb.from("kb_entries").update(pushNote === "ok" ? { pushed_at: new Date().toISOString(), push_note: "ok" } : { push_note: pushNote }).eq("id", id);
    } else if (hook) {
      try {
        const res = await fetch(hook, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ key, title, body, version }), signal: AbortSignal.timeout(10_000),
        });
        pushNote = res.ok ? "ok" : `HTTP ${res.status}`;
      } catch (e) {
        pushNote = e instanceof Error ? e.message : "push failed";
      }
      await sb.from("kb_entries").update(pushNote === "ok" ? { pushed_at: new Date().toISOString(), push_note: "ok" } : { push_note: pushNote }).eq("id", id);
    }
  }
  return { ok: true, id, key, version, push: pushNote };
}
