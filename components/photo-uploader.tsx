"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { supabaseBrowser } from "@/lib/supabase/browser";
import { addPhotos } from "@/app/(app)/actions";

const MAX_EDGE = 2048;   // Zillow prefers ≤ 2048×1536, ≥ 415×330, landscape

async function shrink(file: File): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("encode failed"))), "image/jpeg", 0.86));
  return { blob, width: w, height: h };
}

export function PhotoUploader({ unitId }: { unitId: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setError(null);
    const sb = supabaseBrowser();
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL!.replace(/\/$/, "");
    const done: { path: string; url: string; width: number; height: number }[] = [];
    try {
      for (let i = 0; i < files.length; i++) {
        setBusy(`Uploading ${i + 1} of ${files.length}…`);
        const { blob, width, height } = await shrink(files[i]);
        const path = `${unitId}/${crypto.randomUUID()}.jpg`;
        const { error } = await sb.storage.from("listing-photos").upload(path, blob, { contentType: "image/jpeg", cacheControl: "31536000" });
        if (error) throw new Error(error.message);
        done.push({ path, url: `${base}/storage/v1/object/public/listing-photos/${path}`, width, height });
      }
      const r = await addPhotos(unitId, done);
      if (r && "error" in r) throw new Error(r.error);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      <label className="btn-ghost cursor-pointer">
        {busy ?? "Add photos"}
        <input ref={input} type="file" accept="image/*" multiple className="hidden" disabled={!!busy} onChange={(e) => upload(e.target.files)} />
      </label>
      {error && <div className="text-sm text-red-700">{error}</div>}
      <p className="text-xs text-slate-500">Landscape photos, no people or text overlays (listing sites reject those). Photos are resized automatically.</p>
    </div>
  );
}
