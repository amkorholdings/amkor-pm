// Run this in the browser console (or the Claude pane) while signed in to Buildium at amkorholdingsllc.managebuilding.com.
// It captures every active lease's balance, recurring transactions and ledger, and sends them to amkor-pm's delta sync.
// Usage: paste, then:  await buildiumDelta("https://amkor-pm.vercel.app", "<IMPORT_TOKEN>", { dry: false })
async function buildiumDelta(appUrl, token, { dry = false } = {}) {
  const H = { headers: { accept: "application/json" } };
  const j = async (p) => { const r = await fetch(p, H); if (!r.ok) throw new Error(`${p}: ${r.status}`); return r.json(); };
  const list = await j("/manager/api/leases?LeaseStatuses=1&LeaseStatuses=3");
  const leases = Array.isArray(list) ? list : Object.values(list).find(Array.isArray);
  const out = [];
  for (const l of leases) {
    const [balance, recurring, ledger] = await Promise.all([
      j(`/manager/api/leases/${l.Id}/balanceSummary`).catch(() => null),
      j(`/manager/api/leases/${l.Id}/recurringTransactions`).catch(() => []),
      j(`/manager/api/leases/${l.Id}/ledgerByDate`).catch(() => []),
    ]);
    const rows = Array.isArray(ledger) ? ledger : (ledger.Rows || ledger.Items || Object.values(ledger).find(Array.isArray) || []);
    out.push({ Id: l.Id, Rent: l.Rent, LeaseEndDate: l.LeaseEndDate, balance, recurring,
      ledger: rows.map((e) => ({ Id: e.Id, Date: e.Date, TransactionType: e.TransactionType, Memo: e.Memo, Amount: e.Amount, PaymentMethodId: e.PaymentMethodId, CheckNumber: e.CheckNumber, ReversedTransactionId: e.ReversedTransactionId, Entries: (e.Entries || []).map((x) => ({ Name: x.Name, Amount: x.Amount })) })) });
  }
  const r = await fetch(`${appUrl}/api/import/delta${dry ? "?dry=1" : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ exported_at: new Date().toISOString(), leases: out }) });
  return r.json();
}
