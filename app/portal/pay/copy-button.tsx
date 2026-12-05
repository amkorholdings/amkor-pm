"use client";
import { useState } from "react";

/** Small "Copy" button for account and routing numbers. */
export default function CopyButton({ value, label = "Copy", doneLabel = "Copied" }: { value: string; label?: string; doneLabel?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn-ghost px-2 py-0.5 text-xs"
      onClick={async () => {
        try { await navigator.clipboard.writeText(value); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard blocked: the number is still on screen */ }
      }}
    >
      {done ? doneLabel : label}
    </button>
  );
}
