"use client";
import { useState } from "react";

declare global {
  interface Window {
    Plaid?: { create: (o: { token: string; onSuccess: (t: string, meta: { institution?: { name?: string } }) => void; onExit?: () => void }) => { open: () => void } };
  }
}

function loadPlaid(): Promise<void> {
  if (window.Plaid) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't load Plaid"));
    document.head.appendChild(s);
  });
}

/** Opens Plaid Link; the chosen owner's books get one ledger account per bank or card account. */
export function ConnectBank({ owners }: { owners: { id: string; name: string }[] }) {
  const [ownerId, setOwnerId] = useState(owners.find((o) => /amkor/i.test(o.name))?.id ?? owners[0]?.id ?? "");
  const [msg, setMsg] = useState("");
  async function connect() {
    setMsg("Opening Plaid…");
    try {
      await loadPlaid();
      const r = await fetch("/api/plaid/link-token", { method: "POST" });
      const { link_token, error } = await r.json();
      if (error) throw new Error(error);
      window.Plaid!.create({
        token: link_token,
        onSuccess: async (public_token, meta) => {
          setMsg("Saving accounts and importing transactions…");
          const res = await fetch("/api/plaid/exchange", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ public_token, owner_id: ownerId, institution_name: meta.institution?.name }),
          });
          const out = await res.json();
          setMsg(out.error ? `Error: ${out.error}` : `Connected ${out.accounts.length} account(s); imported ${out.sync.added} transactions.`);
        },
        onExit: () => setMsg(""),
      }).open();
    } catch (e) { setMsg(`Error: ${(e as Error).message}`); }
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} className="input max-w-xs">
        {owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      <button onClick={connect} disabled={!ownerId} className="btn">Connect a bank or card</button>
      <span className="text-sm text-slate-600">{msg}</span>
    </div>
  );
}
