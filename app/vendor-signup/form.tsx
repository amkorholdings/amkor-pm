"use client";
import { useState } from "react";
import { submitVendor } from "./actions";

/** Shrinks a phone photo to ~1280px JPEG so several fit in one upload. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif") return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.7));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}

export function VendorForm({ error }: { error?: string }) {
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(0);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    const form = e.currentTarget;
    const fd = new FormData(form);
    const picked = fd.getAll("photos").filter((x): x is File => x instanceof File && x.size > 0).slice(0, 8);
    fd.delete("photos");
    for (const p of await shrink0(picked)) fd.append("photos", p);
    await submitVendor(fd);
  }
  async function shrink0(list: File[]) { const out: File[] = []; for (const f of list) out.push(await shrink(f)); return out; }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      {error && <div className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <div className="hidden" aria-hidden="true"><label>Company site<input name="company_site" tabIndex={-1} autoComplete="off" /></label></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label">Your name or company *</label><input name="name" required className="input" /></div>
        <div><label className="label">Main trade</label><input name="trade" className="input" placeholder="plumber, roofer, general repairs…" /></div>
        <div><label className="label">Phone *</label><input name="phone" type="tel" className="input" /></div>
        <div><label className="label">Email</label><input name="email" type="email" className="input" /></div>
        <div className="sm:col-span-2"><label className="label">Mailing address</label><input name="address" className="input" /></div>
      </div>
      <div><label className="label">What work do you do? *</label>
        <textarea name="services" required rows={5} className="input" placeholder="Examples: roof and subfloor repair, plumbing, skirting, decks and steps, flooring, painting, HVAC, make-ready turns…" /></div>
      <div><label className="label">Where do you work?</label><input name="service_area" className="input" placeholder="Hickory, Granite Falls, Connelly Springs, Gastonia…" /></div>
      <div><label className="label">Website or Facebook page showing your work</label><input name="website" className="input" placeholder="yourwebsite.com" /></div>
      <div>
        <label className="label">Photos of your work (up to 8)</label>
        <input name="photos" type="file" accept="image/*" multiple className="input" onChange={(e) => setCount(Math.min(8, e.target.files?.length ?? 0))} />
        <p className="mt-1 text-xs text-slate-500">{count ? `${count} photo${count === 1 ? "" : "s"} selected.` : "Before-and-after shots are great."}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label">Do you carry liability insurance?</label>
          <select name="insured" className="input" defaultValue=""><option value="">Choose…</option><option value="yes">Yes</option><option value="no">No</option></select></div>
        <div><label className="label">License number (if you have one)</label><input name="license_info" className="input" /></div>
      </div>
      <div><label className="label">Rates (hourly or per job, optional)</label><input name="rate_notes" className="input" /></div>
      <div><label className="label">Anything else we should know?</label><textarea name="notes" rows={3} className="input" /></div>
      <button className="btn" disabled={busy}>{busy ? "Sending…" : "Send my information"}</button>
      <p className="text-xs text-slate-500">We review every application. Sending this does not guarantee work. If we need a W-9 for tax reporting we will ask for it later; please do not put tax ID numbers in this form.</p>
    </form>
  );
}
