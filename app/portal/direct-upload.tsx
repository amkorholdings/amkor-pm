"use client";
import { useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/browser";

export type Uploaded = { path: string; name: string; mime: string; size: number };

const MAX_EDGE = 1600;

async function shrink(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not read that image"))), "image/jpeg", 0.85));
}

/**
 * Uploads files straight from the browser to a private Supabase Storage bucket under `<folder>/<uuid>.<ext>`
 * (server actions are capped at ~1 MB, so files never pass through them) and puts the resulting paths in a hidden
 * `uploads` field as JSON. The server action re-validates every path against the signed-in user's folder.
 */
export default function DirectUpload({ bucket, folder, accept, maxFiles = 1, maxMB = 10, shrinkImages = false, label = "Choose file" }: {
  bucket: "maintenance-photos" | "lease-documents"; folder: string; accept: string; maxFiles?: number; maxMB?: number; shrinkImages?: boolean; label?: string;
}) {
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  async function pick(list: FileList | null) {
    if (!list?.length) return;
    setError(null);
    if (files.length + list.length > maxFiles) { setError(`You can attach up to ${maxFiles} file${maxFiles > 1 ? "s" : ""}.`); if (input.current) input.current.value = ""; return; }
    const sb = supabaseBrowser();
    const added: Uploaded[] = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const f = list[i];
        setBusy(`Uploading ${i + 1} of ${list.length}…`);
        const isImage = f.type.startsWith("image/");
        const body: Blob = shrinkImages && isImage ? await shrink(f) : f;
        if (body.size > maxMB * 1024 * 1024) throw new Error(`${f.name} is larger than ${maxMB} MB.`);
        const ext = shrinkImages && isImage ? "jpg" : (f.name.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "bin";
        const mime = shrinkImages && isImage ? "image/jpeg" : f.type || "application/octet-stream";
        const path = `${folder}/${crypto.randomUUID()}.${ext}`;
        const { error: e } = await sb.storage.from(bucket).upload(path, body, { contentType: mime, cacheControl: "3600" });
        if (e) throw new Error(e.message);
        added.push({ path, name: f.name, mime, size: body.size });
      }
      setFiles((x) => [...x, ...added]);
    } catch (e) {
      setError((e as Error).message);
      setFiles((x) => [...x, ...added]);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="space-y-1">
      <input type="hidden" name="uploads" value={JSON.stringify(files)} />
      <label className="btn-ghost inline-block cursor-pointer">
        {busy ?? label}
        <input ref={input} type="file" accept={accept} multiple={maxFiles > 1} className="hidden" disabled={!!busy || files.length >= maxFiles} onChange={(e) => pick(e.target.files)} />
      </label>
      {files.length > 0 && (
        <ul className="text-xs text-slate-600">
          {files.map((f) => (
            <li key={f.path}>✓ {f.name} <button type="button" className="text-red-700 hover:underline" onClick={() => setFiles((x) => x.filter((y) => y.path !== f.path))}>remove</button></li>
          ))}
        </ul>
      )}
      {error && <div className="text-xs text-red-700">{error}</div>}
    </div>
  );
}
