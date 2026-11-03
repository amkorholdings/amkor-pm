'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { loadStripe, type Stripe, type StripeElements } from '@stripe/stripe-js';

type Quote = { label: string; method: 'card' | 'ach'; base: number; fee: number; total: number; feePercent: number };

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const cents = (n: number) => Math.max(100, Math.round(n * 100));
const ordinal = (d: number) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'}`;

const appearance = { theme: 'stripe' as const, variables: { colorPrimary: '#1f6f5c', borderRadius: '6px' } };
const METHOD_TYPES = ['card', 'us_bank_account'];

async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
}

// Mounts a Stripe Payment Element in a div and keeps it for the life of the component.
function usePaymentElement(stripe: Stripe | null, options: Record<string, unknown> | null) {
  const ref = useRef<HTMLDivElement>(null);
  const [elements, setElements] = useState<StripeElements | null>(null);
  useEffect(() => {
    if (!stripe || !options || !ref.current) return;
    // Options for deferred-intent Elements; the types don't cover every combination.
    const els = stripe.elements(options as never);
    const pe = els.create('payment', { layout: 'tabs' });
    pe.mount(ref.current);
    setElements(els);
    return () => pe.destroy();
    // Mount once; amount changes are pushed with elements.update below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stripe]);
  return { ref, elements };
}

export function PayPanel(props: {
  publishableKey: string | null;
  amountDue: number;
  monthlyRent: number;
  feePercent: number;
  autopay: { label: string; day: number; lastError: string | null } | null;
}) {
  const router = useRouter();
  const [stripe, setStripe] = useState<Stripe | null>(null);
  useEffect(() => {
    if (props.publishableKey) loadStripe(props.publishableKey).then(setStripe);
  }, [props.publishableKey]);

  if (!props.publishableKey) {
    return <p className="muted">Online payments are being set up. Please use the bank details below for now.</p>;
  }

  return (
    <>
      <PayNow stripe={stripe} amountDue={props.amountDue} feePercent={props.feePercent} onDone={() => router.refresh()} />
      <Autopay
        stripe={stripe}
        monthlyRent={props.monthlyRent}
        feePercent={props.feePercent}
        current={props.autopay}
        onDone={() => router.refresh()}
      />
    </>
  );
}

function PayNow({ stripe, amountDue, feePercent, onDone }: { stripe: Stripe | null; amountDue: number; feePercent: number; onDone: () => void }) {
  const [amount, setAmount] = useState(amountDue > 0 ? amountDue.toFixed(2) : '');
  const [step, setStep] = useState<'enter' | 'review' | 'done'>('enter');
  const [q, setQ] = useState<Quote | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneText, setDoneText] = useState('');
  const options = useRef({
    mode: 'payment',
    currency: 'usd',
    amount: cents(amountDue > 0 ? amountDue : 1),
    paymentMethodCreation: 'manual',
    paymentMethodTypes: METHOD_TYPES,
    appearance,
  }).current;
  const { ref, elements } = usePaymentElement(stripe, options);

  const value = Number(amount.replace(/[$,\s]/g, ''));
  useEffect(() => {
    if (elements && Number.isFinite(value) && value >= 1) elements.update({ amount: cents(value) });
  }, [elements, value]);

  async function review() {
    if (!stripe || !elements) return;
    setError(null);
    if (!Number.isFinite(value) || value < 1) return setError('Enter an amount of at least $1.00.');
    setBusy(true);
    try {
      const { error: submitError } = await elements.submit();
      if (submitError) return setError(submitError.message ?? 'Check your payment details.');
      const { error: tokenError, confirmationToken } = await stripe.createConfirmationToken({ elements });
      if (tokenError || !confirmationToken) return setError(tokenError?.message ?? 'Check your payment details.');
      const res = await post<Quote & { error?: string }>('/portal/pay/quote', { token: confirmationToken.id, amount: value });
      if (res.error) return setError(res.error);
      setToken(confirmationToken.id);
      setQ(res);
      setStep('review');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!stripe || !q || !token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await post<{ status: string; message?: string; client_secret?: string }>('/portal/pay/confirm', {
        token,
        amount: q.base,
        total: q.total,
      });
      if (res.status === 'requires_action' && res.client_secret) {
        const { error: actionError, paymentIntent } = await stripe.handleNextAction({ clientSecret: res.client_secret });
        if (actionError) {
          setStep('enter');
          return setError(actionError.message ?? 'The payment was not confirmed.');
        }
        res.status = paymentIntent?.status === 'requires_action' ? 'verify' : (paymentIntent?.status ?? 'failed');
      }
      if (res.status === 'checking') {
        setDoneText(
          "We're confirming your payment with the bank. Please check back in a few minutes before paying again, so you aren't charged twice.",
        );
      } else if (res.status === 'verify') {
        setDoneText('Stripe emailed you a link to verify your bank account. Your payment goes through after you verify it.');
      } else if (res.status === 'succeeded') {
        setDoneText(`Thank you. Your payment of ${usd(q.total)} went through. A receipt is on its way to your email.`);
      } else if (res.status === 'processing') {
        setDoneText(
          `Thank you. Your bank payment of ${usd(q.total)} is on its way. Bank payments take 3 to 5 business days to clear and show as paid.`,
        );
      } else {
        setStep('enter');
        return setError(res.message ?? 'The payment did not go through.');
      }
      setStep('done');
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h2 style={{ marginTop: 0 }}>Pay now</h2>
      <p className="muted">
        {feePercent > 0
          ? `Bank account (ACH) and debit cards are free. Credit cards add a surcharge of up to ${feePercent}%, shown before you pay.`
          : 'Pay by bank account (ACH) or card. No fees.'}
      </p>

      <div style={{ display: step === 'enter' ? 'grid' : 'none', gap: 12 }}>
        <label htmlFor="pay-amount">Amount</label>
        <input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" />
        <div ref={ref} />
        <button type="button" onClick={review} disabled={busy || !elements}>
          {busy ? 'Checking…' : 'Review payment'}
        </button>
      </div>

      {step === 'review' && q && (
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ margin: 0 }}>Paying with {q.label}</p>
          <table>
            <tbody>
              <tr>
                <td>Payment</td>
                <td style={{ textAlign: 'right' }}>{usd(q.base)}</td>
              </tr>
              {q.fee > 0 && (
                <tr>
                  <td>Credit card surcharge ({q.feePercent}%)</td>
                  <td style={{ textAlign: 'right' }}>{usd(q.fee)}</td>
                </tr>
              )}
              <tr>
                <td>
                  <strong>Total</strong>
                </td>
                <td style={{ textAlign: 'right' }}>
                  <strong>{usd(q.total)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
          {q.fee > 0 && <p className="muted" style={{ margin: 0 }}>To skip the surcharge, go back and pay with a bank account or debit card.</p>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={confirm} disabled={busy}>
              {busy ? 'Paying…' : `Pay ${usd(q.total)}`}
            </button>
            <button type="button" onClick={() => setStep('enter')} disabled={busy} style={{ background: '#fff', color: 'var(--text)', border: '1px solid var(--border)' }}>
              Change payment method
            </button>
          </div>
        </div>
      )}

      {step === 'done' && <p>{doneText}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}

function Autopay({
  stripe,
  monthlyRent,
  feePercent,
  current,
  onDone,
}: {
  stripe: Stripe | null;
  monthlyRent: number;
  feePercent: number;
  current: { label: string; day: number; lastError: string | null } | null;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(current?.day ?? 1);
  const [step, setStep] = useState<'enter' | 'review' | 'done'>('enter');
  const [q, setQ] = useState<Quote | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneText, setDoneText] = useState('');
  const options = useRef({ mode: 'setup', currency: 'usd', paymentMethodCreation: 'manual', paymentMethodTypes: METHOD_TYPES, appearance }).current;
  const { ref, elements } = usePaymentElement(open ? stripe : null, options);

  async function review() {
    if (!stripe || !elements) return;
    setBusy(true);
    setError(null);
    try {
      const { error: submitError } = await elements.submit();
      if (submitError) return setError(submitError.message ?? 'Check your payment details.');
      const { error: tokenError, confirmationToken } = await stripe.createConfirmationToken({ elements });
      if (tokenError || !confirmationToken) return setError(tokenError?.message ?? 'Check your payment details.');
      const res = await post<Quote & { error?: string }>('/portal/pay/quote', { token: confirmationToken.id, amount: monthlyRent || 1 });
      if (res.error) return setError(res.error);
      setToken(confirmationToken.id);
      setQ(res);
      setStep('review');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!stripe || !token) return;
    setBusy(true);
    setError(null);
    try {
      let res = await post<{ status: string; message?: string; label?: string; client_secret?: string; setup_intent_id?: string }>(
        '/portal/autopay/start',
        { token, day },
      );
      if (res.status === 'requires_action' && res.client_secret) {
        const { error: actionError } = await stripe.handleNextAction({ clientSecret: res.client_secret });
        if (actionError) {
          setStep('enter');
          return setError(actionError.message ?? 'Autopay was not set up.');
        }
        res = await post('/portal/autopay/finish', { setup_intent_id: res.setup_intent_id });
      }
      if (res.status === 'saved') {
        setDoneText(`Autopay is on. ${res.label} will be charged your full balance on the ${ordinal(day)} of each month.`);
      } else if (res.status === 'pending') {
        setDoneText(res.message ?? 'Autopay will start once your bank account is verified.');
      } else {
        setStep('enter');
        return setError(res.message ?? 'Autopay was not set up.');
      }
      setStep('done');
      onDone();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h2 style={{ marginTop: 0 }}>Autopay</h2>
      {current ? (
        <>
          <p>
            On. {current.label} is charged your full balance on the {ordinal(current.day)} of each month.
          </p>
          {current.lastError && <p className="error">Last autopay failed: {current.lastError}</p>}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {!open && (
              <button type="button" onClick={() => setOpen(true)}>
                Change card or bank account
              </button>
            )}
            <form action="/portal/autopay/cancel" method="post">
              <button type="submit" style={{ background: '#fff', color: 'var(--danger)', border: '1px solid var(--border)' }}>
                Turn off autopay
              </button>
            </form>
          </div>
        </>
      ) : (
        !open && (
          <>
            <p className="muted">Never miss rent. We charge your full balance automatically on the day you pick.</p>
            <button type="button" onClick={() => setOpen(true)}>
              Set up autopay
            </button>
          </>
        )
      )}

      {open && (
        <div style={{ display: step === 'enter' ? 'grid' : 'none', gap: 12, marginTop: 12 }}>
          <label htmlFor="autopay-day">Charge on this day each month</label>
          <select id="autopay-day" value={day} onChange={(e) => setDay(Number(e.target.value))} style={{ maxWidth: 200 }}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <option key={d} value={d}>
                {ordinal(d)}
              </option>
            ))}
          </select>
          <div ref={ref} />
          <button type="button" onClick={review} disabled={busy || !elements}>
            {busy ? 'Checking…' : 'Review autopay'}
          </button>
        </div>
      )}

      {step === 'review' && q && (
        <div style={{ display: 'grid', gap: 10 }}>
          <p style={{ margin: 0 }}>
            {q.label} will be charged your full balance on the {ordinal(day)} of each month.
          </p>
          {q.fee > 0 ? (
            <p style={{ margin: 0 }}>
              This is a credit card, so each charge adds a {q.feePercent}% surcharge (for {usd(q.base)} rent, that is {usd(q.fee)}). A bank
              account or debit card is free.
            </p>
          ) : (
            <p style={{ margin: 0 }}>No fee.</p>
          )}
          <p className="muted" style={{ margin: 0 }}>
            By turning on autopay you allow Amkor Holdings, LLC to make these charges until you turn autopay off here.
          </p>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={confirm} disabled={busy}>
              {busy ? 'Saving…' : 'Turn on autopay'}
            </button>
            <button type="button" onClick={() => setStep('enter')} disabled={busy} style={{ background: '#fff', color: 'var(--text)', border: '1px solid var(--border)' }}>
              Change payment method
            </button>
          </div>
        </div>
      )}

      {step === 'done' && <p>{doneText}</p>}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
