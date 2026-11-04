"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { loadStripe, type Stripe, type StripeElements } from "@stripe/stripe-js";

type Quote = { label: string; method: "card" | "ach"; baseCents: number; feeCents: number; totalCents: number; feePercent: number; error?: string };
type Result = { status: string; message?: string; client_secret?: string; setup_intent_id?: string; label?: string; checkout_id?: string };

const usd = (cents: number) => (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
const appearance = { theme: "stripe" as const, variables: { colorPrimary: "#047857", borderRadius: "8px" } };
const TYPES = ["card", "us_bank_account"];

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.json();
}

/** Mounts a Stripe Payment Element once and keeps it for the life of the component. */
function usePaymentElement(stripe: Stripe | null, options: Record<string, unknown>) {
  const ref = useRef<HTMLDivElement>(null);
  const [elements, setElements] = useState<StripeElements | null>(null);
  useEffect(() => {
    if (!stripe || !ref.current) return;
    const els = stripe.elements(options as never);
    const pe = els.create("payment", { layout: "tabs" });
    pe.mount(ref.current);
    setElements(els);
    return () => pe.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripe]);
  return { ref, elements };
}

export function PayPanel(p: {
  leaseId: string; publishableKey: string | null; amountDueCents: number; rentCents: number; feePercent: number; rentDueDay: number;
  autopay: { label: string; day: number; lastError: string | null } | null;
}) {
  const router = useRouter();
  const [stripe, setStripe] = useState<Stripe | null>(null);
  useEffect(() => { if (p.publishableKey) loadStripe(p.publishableKey).then(setStripe); }, [p.publishableKey]);
  if (!p.publishableKey) {
    return <div className="card rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Online payments aren&apos;t turned on yet. Please use the bank details below or call the office.</div>;
  }
  return (
    <>
      <PayNow stripe={stripe} {...p} onDone={() => router.refresh()} />
      <Autopay stripe={stripe} {...p} onDone={() => router.refresh()} />
    </>
  );
}

function PayNow({ stripe, leaseId, amountDueCents, feePercent, onDone }: { stripe: Stripe | null; leaseId: string; amountDueCents: number; feePercent: number; onDone: () => void }) {
  const [amount, setAmount] = useState(amountDueCents >= 100 ? (amountDueCents / 100).toFixed(2) : "");
  const [step, setStep] = useState<"enter" | "review" | "done">("enter");
  const [q, setQ] = useState<Quote | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const opts = useRef({ mode: "payment", currency: "usd", amount: Math.max(100, amountDueCents), paymentMethodCreation: "manual", allowedPaymentMethodTypes: TYPES, appearance }).current;
  const { ref, elements } = usePaymentElement(stripe, opts);
  const cents = Math.round(Number(amount.replace(/[$,\s]/g, "")) * 100);
  useEffect(() => { if (elements && Number.isInteger(cents) && cents >= 100) elements.update({ amount: cents }); }, [elements, cents]);

  async function review() {
    if (!stripe || !elements) return;
    setError(null);
    if (!Number.isInteger(cents) || cents < 100) return setError("Enter an amount of at least $1.00.");
    setBusy(true);
    try {
      const { error: se } = await elements.submit();
      if (se) return setError(se.message ?? "Check your payment details.");
      const { error: te, confirmationToken } = await stripe.createConfirmationToken({ elements });
      if (te || !confirmationToken) return setError(te?.message ?? "Check your payment details.");
      const res = await post<Quote>("/portal/pay/quote", { lease_id: leaseId, token: confirmationToken.id, amount: (cents / 100).toFixed(2) });
      if (res.error) return setError(res.error);
      setToken(confirmationToken.id); setQ(res); setStep("review");
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!stripe || !q || !token) return;
    setBusy(true); setError(null);
    try {
      const res = await post<Result>("/portal/pay/confirm", { lease_id: leaseId, token, amount: (q.baseCents / 100).toFixed(2), total_cents: q.totalCents });
      if (res.status === "requires_action" && res.client_secret) {
        const { error: ae, paymentIntent } = await stripe.handleNextAction({ clientSecret: res.client_secret });
        if (ae) { setStep("enter"); return setError(ae.message ?? "The payment wasn't confirmed."); }
        res.status = paymentIntent?.status === "requires_action" ? "verify" : (paymentIntent?.status ?? "checking");
      }
      if (res.status === "succeeded") setDone(`Thank you. Your payment of ${usd(q.totalCents)} went through and is on your ledger. A receipt is on its way to your email.`);
      else if (res.status === "processing") setDone(`Thank you. Your bank payment of ${usd(q.totalCents)} is on its way. Bank payments take 3 to 5 business days to clear and show on your ledger.`);
      else if (res.status === "verify") setDone("Stripe emailed you a link to verify your bank account. Your payment goes through after you verify it.");
      else if (res.status === "checking") setDone("We're confirming your payment with the bank. Please check back in a few minutes before paying again, so you aren't charged twice.");
      else { setStep("enter"); return setError(res.message ?? "The payment didn't go through."); }
      setStep("done"); onDone();
    } finally { setBusy(false); }
  }

  return (
    <div className="card space-y-4">
      <div className="h2">Pay now</div>
      <p className="text-sm text-slate-600">
        {feePercent > 0
          ? `Bank account (ACH) and debit cards are free. Credit cards add a surcharge of up to ${feePercent}%, shown before you pay.`
          : "Pay by bank account (ACH) or card. No fees."}
      </p>
      <div className={step === "enter" ? "space-y-4" : "hidden"}>
        <div>
          <label className="label" htmlFor="pay-amount">Amount to pay</label>
          <div className="flex items-center gap-2">
            <span className="text-slate-500">$</span>
            <input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className="input max-w-[12rem]" />
          </div>
        </div>
        <div ref={ref} />
        <button type="button" className="btn" onClick={review} disabled={busy || !elements}>{busy ? "Checking…" : "Review payment"}</button>
      </div>
      {step === "review" && q && (
        <div className="space-y-3">
          <div className="text-sm">Paying with {q.label}</div>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-sm">
            <dt>Payment</dt><dd className="text-right">{usd(q.baseCents)}</dd>
            {q.feeCents > 0 && <><dt>Credit card surcharge ({q.feePercent}%)</dt><dd className="text-right">{usd(q.feeCents)}</dd></>}
            <dt className="font-semibold">Total</dt><dd className="text-right font-semibold">{usd(q.totalCents)}</dd>
          </dl>
          {q.feeCents > 0 && <p className="text-xs text-slate-500">To skip the surcharge, go back and pay with a bank account or debit card.</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={confirm} disabled={busy}>{busy ? "Paying…" : `Pay ${usd(q.totalCents)}`}</button>
            <button type="button" className="btn-ghost" onClick={() => setStep("enter")} disabled={busy}>Change payment method</button>
          </div>
        </div>
      )}
      {step === "done" && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{done}</p>}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}

function Autopay({ stripe, leaseId, rentCents, rentDueDay, autopay, onDone }: {
  stripe: Stripe | null; leaseId: string; rentCents: number; rentDueDay: number;
  autopay: { label: string; day: number; lastError: string | null } | null; onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(autopay?.day ?? Math.min(28, Math.max(1, rentDueDay || 1)));
  const [step, setStep] = useState<"enter" | "review" | "done">("enter");
  const [q, setQ] = useState<Quote | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState("");
  const opts = useRef({ mode: "setup", currency: "usd", paymentMethodCreation: "manual", allowedPaymentMethodTypes: TYPES, appearance }).current;
  const { ref, elements } = usePaymentElement(open ? stripe : null, opts);

  async function review() {
    if (!stripe || !elements) return;
    setBusy(true); setError(null);
    try {
      const { error: se } = await elements.submit();
      if (se) return setError(se.message ?? "Check your payment details.");
      const { error: te, confirmationToken } = await stripe.createConfirmationToken({ elements });
      if (te || !confirmationToken) return setError(te?.message ?? "Check your payment details.");
      const res = await post<Quote>("/portal/pay/quote", { lease_id: leaseId, token: confirmationToken.id, amount: (Math.max(100, rentCents) / 100).toFixed(2) });
      if (res.error) return setError(res.error);
      setToken(confirmationToken.id); setQ(res); setStep("review");
    } finally { setBusy(false); }
  }

  async function confirm() {
    if (!stripe || !token) return;
    setBusy(true); setError(null);
    try {
      let res = await post<Result>("/portal/autopay/start", { lease_id: leaseId, token, day });
      if (res.status === "requires_action" && res.client_secret) {
        const { error: ae } = await stripe.handleNextAction({ clientSecret: res.client_secret });
        if (ae) { setStep("enter"); return setError(ae.message ?? "Autopay wasn't set up."); }
        res = await post<Result>("/portal/autopay/finish", { lease_id: leaseId, setup_intent_id: res.setup_intent_id });
      }
      if (res.status === "saved") setDone(`Autopay is on. ${res.label} will be charged your balance due on the ${ordinal(day)} of each month.`);
      else if (res.status === "pending") setDone(res.message ?? "Autopay starts once your bank account is verified.");
      else { setStep("enter"); return setError(res.message ?? "Autopay wasn't set up."); }
      setStep("done"); onDone();
    } finally { setBusy(false); }
  }

  return (
    <div className="card space-y-4">
      <div className="h2">Autopay</div>
      {autopay ? (
        <div className="space-y-2 text-sm">
          <p>On. {autopay.label} is charged your balance due on the {ordinal(autopay.day)} of each month.</p>
          {autopay.lastError && <p className="rounded-lg bg-red-50 p-3 text-red-700">Last autopay failed: {autopay.lastError}</p>}
          <div className="flex flex-wrap gap-2">
            {!open && <button type="button" className="btn-ghost" onClick={() => setOpen(true)}>Change card or bank account</button>}
            <form action="/portal/autopay/cancel" method="post">
              <input type="hidden" name="lease_id" value={leaseId} />
              <button className="btn-danger">Turn off autopay</button>
            </form>
          </div>
        </div>
      ) : !open && (
        <div className="space-y-2 text-sm">
          <p className="text-slate-600">Never miss rent. We charge your balance due automatically on the day you pick.</p>
          <button type="button" className="btn" onClick={() => setOpen(true)}>Set up autopay</button>
        </div>
      )}
      {open && (
        <div className={step === "enter" ? "space-y-4" : "hidden"}>
          <div>
            <label className="label" htmlFor="autopay-day">Charge on this day each month</label>
            <select id="autopay-day" className="input max-w-[12rem]" value={day} onChange={(e) => setDay(Number(e.target.value))}>
              {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{ordinal(d)}</option>)}
            </select>
          </div>
          <div ref={ref} />
          <button type="button" className="btn" onClick={review} disabled={busy || !elements}>{busy ? "Checking…" : "Review autopay"}</button>
        </div>
      )}
      {step === "review" && q && (
        <div className="space-y-2 text-sm">
          <p>{q.label} will be charged your balance due on the {ordinal(day)} of each month.</p>
          <p>{q.feeCents > 0
            ? `This is a credit card, so each charge adds a ${q.feePercent}% surcharge (for ${usd(q.baseCents)} rent, that's ${usd(q.feeCents)}). A bank account or debit card is free.`
            : "No fee."}</p>
          <p className="text-xs text-slate-500">By turning on autopay you allow Amkor Holdings, LLC to make these charges until you turn autopay off here.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn" onClick={confirm} disabled={busy}>{busy ? "Saving…" : "Turn on autopay"}</button>
            <button type="button" className="btn-ghost" onClick={() => setStep("enter")} disabled={busy}>Change payment method</button>
          </div>
        </div>
      )}
      {step === "done" && <p className="rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{done}</p>}
      {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </div>
  );
}
