export function Flash({ error, message }: { error?: string; message?: string }) {
  if (!error && !message) return null;
  return (
    <div className={`mb-4 rounded-lg p-3 text-sm ${error ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>
      {error ?? message}
    </div>
  );
}

const tones: Record<string, string> = {
  occupied: "bg-emerald-100 text-emerald-800", active: "bg-emerald-100 text-emerald-800",
  vacant: "bg-amber-100 text-amber-800", draft: "bg-slate-100 text-slate-700",
  rehab: "bg-sky-100 text-sky-800", eviction: "bg-red-100 text-red-800",
  emergency: "bg-red-100 text-red-800", high: "bg-orange-100 text-orange-800", normal: "bg-slate-100 text-slate-700", low: "bg-slate-100 text-slate-500",
  new: "bg-sky-100 text-sky-800", assigned: "bg-indigo-100 text-indigo-800", in_progress: "bg-amber-100 text-amber-800",
  waiting_parts: "bg-purple-100 text-purple-800", done: "bg-emerald-100 text-emerald-800", cancelled: "bg-slate-100 text-slate-500",
  ended: "bg-slate-100 text-slate-600", off_market: "bg-slate-100 text-slate-600", sold: "bg-slate-100 text-slate-600",
};
export function Badge({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  return <span className={`badge ${tones[value] ?? "bg-slate-100 text-slate-700"}`}>{value.replaceAll("_", " ")}</span>;
}

export function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <label className="label">{label}</label>
      {children}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: React.ReactNode }) {
  return (
    <div className="card">
      <div className="label">{label}</div>
      <div className="text-2xl font-semibold text-slate-900">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

export const CATEGORIES = [
  ["RENT", "Rent"], ["LOT_RENT", "Lot rent"], ["DEPOSIT", "Security deposit"], ["PET_RENT", "Pet rent"],
  ["PET_FEE", "Pet fee"], ["UTILITY", "Utilities"], ["LATE_FEE", "Late fee"], ["NSF_FEE", "Returned payment fee"],
  ["COURT_FEE", "Court / filing fees"], ["MAINT", "Maintenance / damages"], ["OTHER", "Other"],
] as const;

export const METHODS = [
  ["cash", "Cash"], ["money_order", "Money order"], ["ach", "ACH / bank"], ["card", "Card"], ["check", "Check"],
  ["cashapp", "Cash App"], ["zelle", "Zelle"], ["voucher", "Housing voucher (HAP)"], ["bank_transfer", "Bank transfer / Western Union"], ["wire", "Wire"], ["other", "Other"],
] as const;
