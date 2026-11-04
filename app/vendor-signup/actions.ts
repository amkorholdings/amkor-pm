"use server";
import { redirect } from "next/navigation";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";

const s = (f: FormData, k: string, max = 2000) => {
  const v = f.get(k);
  return v === null || String(v).trim() === "" ? null : String(v).trim().slice(0, max);
};
const MAX_PHOTOS = 8;
const MAX_BYTES = 1_200_000; // the browser shrinks photos first; this is a safety cap per photo

function cleanUrl(v: string | null) {
  if (!v) return null;
  const withProto = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  try { const u = new URL(withProto); return u.hostname.includes(".") ? u.toString() : null; } catch { return null; }
}

export async function submitVendor(f: FormData) {
  if (s(f, "company_site")) redirect("/vendor-signup?done=1"); // honeypot: bots fill this hidden field
  const name = s(f, "name", 200), phone = s(f, "phone", 40), email = s(f, "email", 200), services = s(f, "services", 4000);
  if (!name || !services || (!phone && !email)) redirect("/vendor-signup?error=" + encodeURIComponent("Please give your name, what you do, and a phone or email."));

  const db = supabaseAdmin();
  const urls: string[] = [];
  const files = f.getAll("photos").filter((x): x is File => x instanceof File && x.size > 0).slice(0, MAX_PHOTOS);
  const folder = crypto.randomUUID();
  for (const [i, file] of files.entries()) {
    if (!file.type.startsWith("image/") || file.size > MAX_BYTES) continue;
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = `${folder}/${i + 1}.${ext}`;
    const { error } = await db.storage.from("vendor-photos").upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type });
    if (!error) urls.push(db.storage.from("vendor-photos").getPublicUrl(path).data.publicUrl);
  }

  const trade = s(f, "trade", 120);
  const row = {
    name, trade, phone, email, address: s(f, "address", 300), services, service_area: s(f, "service_area", 300),
    website: cleanUrl(s(f, "website", 300)), photo_urls: urls, insured: f.get("insured") === "yes" ? true : f.get("insured") === "no" ? false : null,
    license_info: s(f, "license_info", 300), rate_notes: s(f, "rate_notes", 600), notes: s(f, "notes", 2000),
    is_1099: true, w9_on_file: false, active: false, source: "vendor-signup", review_status: "new",
  };
  const { data, error } = await db.from("vendors").insert(row).select("id").single();
  if (error) redirect("/vendor-signup?error=" + encodeURIComponent("Sorry, something went wrong. Please call or text us."));

  await db.from("attention_items").insert({
    headline: `New vendor application: ${name}${trade ? ` (${trade})` : ""}`,
    detail: services.slice(0, 300), priority: "normal", link: "/maintenance/vendors",
  });
  await audit("vendor-signup", "vendor.apply", "vendors", data.id, { name, trade, photos: urls.length });
  redirect("/vendor-signup?done=1");
}
