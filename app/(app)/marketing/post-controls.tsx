import { CHANNELS, CHANNEL_LABEL } from "@/lib/marketing";
import { createListingPost, removeListingPost, renewListingPost } from "./actions";

export function MarkPostedForm({ unitId, channel }: { unitId: string; channel?: string }) {
  return (
    <details className="text-xs">
      <summary className="btn-ghost cursor-pointer list-none text-xs">Mark posted</summary>
      <form action={createListingPost} className="mt-2 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-2">
        <input type="hidden" name="unit_id" value={unitId} />
        <select name="channel" className="input w-auto" defaultValue={channel ?? "facebook"}>
          {CHANNELS.map((c) => <option key={c} value={c}>{CHANNEL_LABEL[c]}</option>)}
        </select>
        <input name="external_url" className="input w-56" placeholder="Listing URL (optional)" />
        <button className="btn text-xs">Save</button>
      </form>
    </details>
  );
}

export function PostButtons({ id }: { id: string }) {
  return (
    <span className="inline-flex gap-1">
      <form action={renewListingPost}><input type="hidden" name="id" value={id} /><button className="btn-ghost text-xs">Renewed</button></form>
      <form action={removeListingPost}><input type="hidden" name="id" value={id} /><button className="btn-danger">Removed</button></form>
    </span>
  );
}
