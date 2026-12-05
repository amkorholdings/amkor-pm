"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

type PlaidHandler = { open: () => void };
type PlaidGlobal = { create: (cfg: {
  token: string;
  onSuccess: (publicToken: string, metadata: { institution?: { name?: string } | null }) => void;
  onExit: (err: { display_message?: string; error_message?: string } | null) => void;
}) => PlaidHandler };
declare global { interface Window { Plaid?: PlaidGlobal } }

const SRC = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";
const loadPlaid = () => new Promise<PlaidGlobal>((resolve, reject) => {
  if (window.Plaid) return resolve(window.Plaid);
  const el = document.createElement("script");
  el.src = SRC; el.async = true;
  el.onload = () => (window.Plaid ? resolve(window.Plaid) : reject(new Error("Plaid did not load")));
  el.onerror = () => reject(new Error("Could not load Plaid"));
  document.head.appendChild(el);
});

/** Opens Plaid Link; on success posts the public token and the chosen purpose to /api/plaid/exchange. */
export default function PlaidConnect({ disabled }: { disabled?: boolean }) {
  const router = useRouter();
  const [purpose, setPurpose] = useState("shared_branch_deposits");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null);

  async function connect() {
    setBusy(true); setMsg(null);
    try {
      const Plaid = await loadPlaid();
      const r = await fetch("/api/plaid/link-token", { method: "POST" });
      const j = await r.json();
      if (!r.ok || !j.link_token) throw new Error(j.error ?? "Could not start Plaid");
      Plaid.create({
        token: j.link_token,
        onSuccess: async (publicToken, metadata) => {
          try {
            const x = await fetch("/api/plaid/exchange", {
              method: "POST", headers: { "content-type": "application/json" },
              body: JSON.stringify({ public_token: publicToken, purpose, institution_name: metadata.institution?.name ?? null }),
            });
            const out = await x.json();
            if (!x.ok) throw new Error(out.error ?? "Could not save the bank");
            setMsg({ text: `Connected. ${out.accounts?.length ?? 0} account(s) added.`, error: false });
            router.refresh();
          } catch (e) { setMsg({ text: (e as Error).message, error: true }); }
          finally { setBusy(false); }
        },
        onExit: (err) => { if (err) setMsg({ text: err.display_message ?? err.error_message ?? "Plaid closed with an error", error: true }); setBusy(false); },
      }).open();
    } catch (e) {
      setMsg({ text: (e as Error).message, error: true }); setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <select className="input max-w-[16rem]" value={purpose} onChange={(e) => setPurpose(e.target.value)} disabled={busy}>
        <option value="shared_branch_deposits">Shared-branch deposits</option>
        <option value="operating">Operating</option>
        <option value="deposit_trust">Security deposit trust</option>
        <option value="other">Other</option>
      </select>
      <button type="button" className="btn" onClick={connect} disabled={busy || disabled}>{busy ? "Working…" : "Connect a bank account"}</button>
      {msg && <span className={`text-sm ${msg.error ? "text-red-700" : "text-emerald-700"}`}>{msg.text}</span>}
    </div>
  );
}
